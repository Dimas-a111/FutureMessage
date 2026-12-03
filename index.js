const { Client, GatewayIntentBits, Events, ActivityType, ChannelType, PermissionFlagsBits } = require('discord.js');
const fs = require('node:fs/promises');
const path = require('node:path');
require('dotenv').config();

const DATA_DIR = path.join(__dirname, '..', 'data');
const DATA_FILE = path.join(DATA_DIR, 'messages.json');
const MAX_PENDING_PER_USER = 25;
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
let queue = [];
function updateCustomStatus() {
  if (!client.isReady() || !client.user) return;
  const serverCount = client.guilds.cache.size;
  const serverLabel = serverCount === 1 ? "server's message" : "servers' messages";
  client.user.setPresence({
    activities: [{ name: 'Custom Status', type: ActivityType.Custom, state: `Checking ${serverCount} ${serverLabel} • /schedule` }],
    status: 'online',
  });
}

const welcomedGuildIds = new Set();
const welcomingGuildIds = new Set();

async function sendServerWelcome(guild) {
  if (!client.isReady() || welcomedGuildIds.has(guild.id) || welcomingGuildIds.has(guild.id)) return;
  const botMember = guild.members.me;
  if (!botMember) return;
  const canSend = channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)
    && channel.permissionsFor(botMember)?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]);
  const channel = [guild.systemChannel, ...guild.channels.cache.values()].find(canSend);
  if (!channel) {
    console.warn(`Joined ${guild.name}, but could not find a text channel where I can send a welcome message.`);
    return;
  }
  welcomingGuildIds.add(guild.id);
  try {
    await channel.send('Thanks for inviting Future Message! Use `/schedule` to write a note to your future self, and `/letters` to see your upcoming notes. 🕰️');
    welcomedGuildIds.add(guild.id);
  } catch (error) {
    console.error(`Could not send a welcome message in ${guild.name}:`, error.message);
  } finally {
    welcomingGuildIds.delete(guild.id);
  }
}

client.on(Events.GuildCreate, updateCustomStatus);
client.on(Events.GuildCreate, sendServerWelcome);
client.on(Events.GuildDelete, updateCustomStatus);
let saving = Promise.resolve();

async function loadQueue() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const parsed = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('Queue data must be a JSON array.');
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function persistQueue() {
  saving = saving.catch(() => {}).then(async () => {
    const snapshot = JSON.stringify(queue, null, 2);
    const temp = `${DATA_FILE}.tmp`;
    await fs.writeFile(temp, snapshot, 'utf8');
    await fs.rename(temp, DATA_FILE);
  });
  return saving;
}

function scheduleNext() {
  const next = queue.filter(item => item.status === 'pending').sort((a, b) => a.sendAt - b.sendAt)[0];
  if (!next) return;
  const delay = Math.max(0, Math.min(next.sendAt - Date.now(), 2_147_000_000));
  setTimeout(() => deliverDue(), delay).unref();
}

async function deliverDue() {
  const due = queue.filter(item => item.status === 'pending' && item.sendAt <= Date.now());
  for (const item of due) {
    // Mark first to avoid duplicate delivery if the process restarts after sending.
    item.status = 'sent';
    item.sentAt = Date.now();
    await persistQueue();
    try {
      const user = await client.users.fetch(item.userId);
      await user.send({ content: `🕰️ A message from your past self:\n\n${item.message}` });
    } catch (error) {
      item.status = 'failed';
      item.failure = 'Could not send a DM. Check that DMs from this bot are allowed.';
      console.error(`Could not deliver scheduled message ${item.id}:`, error.message);
      await persistQueue();
    }
  }
  scheduleNext();
}

function dateInput(value) {
  // Require an explicit timezone so the intended send time is unambiguous.
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(value)) return NaN;
  return Date.parse(value);
}

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  try {
    if (interaction.commandName === 'schedule') {
      const message = interaction.options.getString('message', true).trim();
      const sendAt = dateInput(interaction.options.getString('send_at', true).trim());
      if (!Number.isFinite(sendAt)) return interaction.reply({ content: 'Please use a valid ISO 8601 date with a timezone, such as `2027-01-15T09:00:00+07:00`.', ephemeral: true });
      if (sendAt <= Date.now()) return interaction.reply({ content: 'Choose a date and time in the future.', ephemeral: true });
      if (sendAt > Date.now() + 5 * 365 * 24 * 60 * 60 * 1000) return interaction.reply({ content: 'Please schedule within the next 5 years.', ephemeral: true });
      if (queue.filter(item => item.userId === interaction.user.id && item.status === 'pending').length >= MAX_PENDING_PER_USER) {
        return interaction.reply({ content: `You can have up to ${MAX_PENDING_PER_USER} upcoming messages at a time.`, ephemeral: true });
      }
      const item = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, userId: interaction.user.id, message, sendAt, status: 'pending', createdAt: Date.now() };
      queue.push(item);
      await persistQueue();
      scheduleNext();
      return interaction.reply({ content: `📬 Saved! I’ll send you a DM <t:${Math.floor(sendAt / 1000)}:F>. Message ID: `${item.id}``, ephemeral: true });
    }

    if (interaction.commandName === 'letters') {
      const items = queue.filter(item => item.userId === interaction.user.id && item.status === 'pending').sort((a, b) => a.sendAt - b.sendAt);
      if (!items.length) return interaction.reply({ content: 'You have no upcoming messages. Use `/schedule` to write one.', ephemeral: true });
      const lines = items.map(item => `• `${item.id}` — <t:${Math.floor(item.sendAt / 1000)}:F> — ${item.message.replace(/\s+/g, ' ').slice(0, 90)}${item.message.length > 90 ? '…' : ''}`);
      return interaction.reply({ content: lines.join('\n'), ephemeral: true });
    }

    if (interaction.commandName === 'cancel') {
      const id = interaction.options.getString('id', true);
      const item = queue.find(entry => entry.id === id && entry.userId === interaction.user.id && entry.status === 'pending');
      if (!item) return interaction.reply({ content: 'I couldn’t find an upcoming message with that ID.', ephemeral: true });
      item.status = 'cancelled';
      await persistQueue();
      return interaction.reply({ content: 'Cancelled that message.', ephemeral: true });
    }
  } catch (error) {
    console.error('Command failed:', error);
    const payload = { content: 'Something went wrong while handling that command. Please try again.', ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

client.once(Events.ClientReady, async readyClient => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  updateCustomStatus();
  for (const guildId of client.guilds.cache.keys()) welcomedGuildIds.add(guildId);
  try {
    queue = await loadQueue();
    await deliverDue();
    const { createWebApp } = require('./web');
    const webApp = createWebApp({ getQueue: () => queue, persistQueue, scheduleNext, maxPending: MAX_PENDING_PER_USER });
    const port = Number(process.env.PORT || 3000);
    webApp.listen(port, () => console.log(`Website listening at ${process.env.BASE_URL || `http://localhost:${port}`}`));
  } catch (error) {
    console.error('Could not load the scheduled messages:', error);
    process.exit(1);
  }
});

if (!process.env.DISCORD_TOKEN) {
  console.error('Set DISCORD_TOKEN in your .env file.');
  process.exit(1);
}
client.login(process.env.DISCORD_TOKEN);









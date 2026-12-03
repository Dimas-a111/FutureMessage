const { REST, Routes, SlashCommandBuilder } = require('discord.js');
require('dotenv').config();

const commands = [
  new SlashCommandBuilder()
    .setName('schedule')
    .setDescription('Send a private message to your future self')
    .addStringOption(option => option.setName('message').setDescription('What do you want to remember?').setRequired(true).setMaxLength(1800))
    .addStringOption(option => option.setName('send_at').setDescription('When to send it, in ISO 8601 (example: 2027-01-15T09:00:00+07:00)').setRequired(true).setMaxLength(40)),
  new SlashCommandBuilder().setName('letters').setDescription('List your upcoming messages to yourself'),
  new SlashCommandBuilder()
    .setName('cancel')
    .setDescription('Cancel one of your upcoming messages')
    .addStringOption(option => option.setName('id').setDescription('The message ID shown by /letters').setRequired(true).setMaxLength(20)),
].map(command => command.toJSON());

async function main() {
  const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
  if (!DISCORD_TOKEN || !CLIENT_ID) throw new Error('Set DISCORD_TOKEN and CLIENT_ID in your .env file.');
  const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
  const route = GUILD_ID
    ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
    : Routes.applicationCommands(CLIENT_ID);
  await rest.put(route, { body: commands });
  console.log(`Registered ${commands.length} slash commands${GUILD_ID ? ' in the test server' : ' globally'}.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });

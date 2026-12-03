# Future Message

A Discord bot and web dashboard for sending private messages to your future self. The dashboard uses your supplied icon and shares its schedule with the Discord bot.

## Requirements

- Node.js 20.11 or newer
- A Discord application and bot created in the [Discord Developer Portal](https://discord.com/developers/applications)

## Setup

1. Create a Discord application and add a bot. Copy the bot token and application ID.
2. In **OAuth2 → General**, copy the client secret. Add `http://localhost:3000/auth/callback` as an OAuth2 redirect URL.
3. Under **OAuth2 → URL Generator**, select `bot` and `applications.commands`. Grant the bot **View Channels** and **Send Messages** so it can post a welcome note in a text channel when invited.
4. Copy `.env.example` to `.env`. Set `DISCORD_TOKEN`, `CLIENT_ID`, and `DISCORD_CLIENT_SECRET`. Use `BASE_URL=http://localhost:3000` and replace `SESSION_SECRET` with a random string at least 32 characters long. You can set `GUILD_ID` to a test server for faster slash-command updates.
5. Run `npm install`, then `npm run deploy` to register the Discord commands.
6. Run `npm start` and open `http://localhost:3000`.

For a public deployment, use an HTTPS `BASE_URL` and add its matching `/auth/callback` address to the Discord OAuth2 redirect list. Keep `.env` private.

## Website

Sign in with Discord to schedule, view, or cancel messages. The website lets you choose a date and time in your local timezone. Messages are private and only visible to the account that created them.

## Discord commands

- `/schedule message:<text> send_at:<date>` — schedule a DM to yourself. Use ISO 8601 with a timezone, for example `2027-01-15T09:00:00+07:00`.
- `/letters` — list upcoming messages.
- `/cancel id:<message ID>` — cancel an upcoming message.

When added to a new server, the bot posts a short welcome in its system channel or the first text channel where it can view and send messages. It will not post the welcome again just because it restarts. The queue is stored in `data/messages.json` and survives restarts. Keep the bot running for scheduled messages to send, and allow DMs from the bot. Back up the data folder to preserve your queue.


# discord-member-tracker

Discord bot that tracks member lifecycle events.

Status: Phase 2 — join/leave logging and configuration commands.

Phase 2 logs joins and leaves. Profile changes, moderation, roles, invites,
boosts, screening, and other tracking arrive in later phases.

## Requirements

- Node.js 26 or newer
- A Discord application and bot token

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. Create the local environment file:

   ```sh
   install -m 600 .env.example .env
   ```

3. Fill in `DISCORD_TOKEN` and `DISCORD_CLIENT_ID` in `.env`.

4. In the Discord Developer Portal, open the bot settings and enable
   **Server Members Intent** under Privileged Gateway Intents.

5. Invite the bot with the `bot` and `applications.commands` scopes. Phase 2 bot
   permissions are View Channels, Send Messages, and Embed Links — permission
   integer `19456`.

6. Register the slash commands:

   ```sh
   npm run commands:deploy
   ```

   Commands are guild-scoped when `DEV_GUILD_ID` is set and global otherwise.
   With `DEV_GUILD_ID` set, the deploy script also clears global commands. When
   switching back to global commands, remove the guild-scoped commands manually.

7. Start the bot:

   ```sh
   npm run dev
   ```

8. In the server, run `/logchannel set channel:#channel`. Keep the log channel
   private so only staff can see member details.

## Commands

`/logchannel` and `/settings` require the Manage Guild permission from the user
running the command; the bot does not need it in Phase 2. Manage Guild is only a
future bot permission for invite tracking, and View Audit Log is only for future
audit attribution. Profile and moderation logging are not part of Phase 2.

| Command                                                    | Purpose                                         |
| ---------------------------------------------------------- | ----------------------------------------------- |
| `/logchannel set channel:<#channel>`                       | Set the channel where member events are logged. |
| `/logchannel disable`                                      | Stop logging to the configured channel.         |
| `/logchannel test`                                         | Send a test message to the log channel.         |
| `/settings view`                                           | Show the current log settings.                  |
| `/settings toggle category:<joins\|leaves> enabled:<bool>` | Enable or disable logging for one category.     |
| `/settings bots enabled:<bool>`                            | Include or exclude bot activity in logs.        |
| `/settings enabled enabled:<bool>`                         | Turn all member logging on or off.              |

## Privacy

Member snapshots are stored only while logging is enabled; when it is disabled,
joins and leaves are not persisted, so tenure data may be stale after logging is
re-enabled. `/logchannel set` warns only about `@everyone` visibility, so review
broad role overrides as well and keep the log channel private. Retention
enforcement arrives in a later phase.

## Production

Run `npm ci`, `npm run build`, and `npm start`, and set `NODE_ENV=production` so
logs stay structured JSON. The SQLite file is created with owner-only
permissions; keep it on a persistent disk.

## Scripts

| Command                   | Purpose                     |
| ------------------------- | --------------------------- |
| `npm run dev`             | Run with watch mode         |
| `npm run commands:deploy` | Register slash commands     |
| `npm run build`           | Compile to `dist/`          |
| `npm start`               | Run the compiled build      |
| `npm run typecheck`       | Type-check source and tests |
| `npm run lint`            | Biome check                 |
| `npm run format`          | Biome check and apply fixes |
| `npm test`                | Run tests once              |
| `npm run test:watch`      | Run tests in watch mode     |
| `npm run check`           | Typecheck, lint, and test   |

## Security

Never commit `.env` or a bot token. The file is gitignored; use the example file
as the template.

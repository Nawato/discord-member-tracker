# discord-member-tracker

Discord bot that tracks member lifecycle events.

Status: Phase 1 — configuration, database, and client bootstrap.

Planned tracking: joins, leaves, kicks, bans, nickname and username changes,
avatars, roles, timeouts, boosts, screening, invite sources, and member history.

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

5. Invite the bot with the `bot` and `applications.commands` scopes. The planned
   permissions are View Channels, Send Messages, Embed Links, View Audit Log,
   and Manage Guild — permission integer `19616`.

6. Start the bot:

   ```sh
   npm run dev
   ```

The bot only connects at this stage. Member-event logging and commands arrive in
Phase 2.

## Production

Run `npm ci`, `npm run build`, and `npm start`, and set `NODE_ENV=production` so
logs stay structured JSON. The SQLite file is created with owner-only
permissions; keep it on a persistent disk.

## Scripts

| Command              | Purpose                     |
| -------------------- | --------------------------- |
| `npm run dev`        | Run with watch mode         |
| `npm run build`      | Compile to `dist/`          |
| `npm start`          | Run the compiled build      |
| `npm run typecheck`  | Type-check source and tests |
| `npm run lint`       | Biome check                 |
| `npm run format`     | Biome check and apply fixes |
| `npm test`           | Run tests once              |
| `npm run test:watch` | Run tests in watch mode     |
| `npm run check`      | Typecheck, lint, and test   |

## Security

Never commit `.env` or a bot token. The file is gitignored; use the example file
as the template.

# discord-member-tracker

Discord bot that tracks member lifecycle events.

Status: Phase 4 — moderation attribution, boosts, and screening.

Phase 4 logs joins, leaves, profile changes (nickname, username and global
display name, global and server avatar), role changes, timeout changes (applied
and removed), and boost starts and ends. Screening completions follow the
`joins` toggle. With View Audit Log, timeout entries also include the moderator
and reason, and kicks, bans, and unbans are attributed to moderators. Without
View Audit Log, bans and unbans still log with an `Unknown` moderator, kicks
cannot be distinguished from leaves, and timeout changes omit the `By` and
reason lines. Ban and member leave events are deduped so a ban produces one log.
Timeout expiry is inferred only when a later member update clears an elapsed
timeout; Discord does not emit a dedicated expiry event. Invite tracking arrives
in Phase 5.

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

5. Invite the bot with the `bot` and `applications.commands` scopes. Phase 4 bot
   permissions are View Channels, Send Messages, and Embed Links — permission
   integer `19456`. Add View Audit Log (`+128`, integer `19584`) for kick, ban,
   unban, and timeout attribution; without it those logs are less detailed.
   Manage Guild remains the user permission for `/logchannel` and `/settings`
   and a future bot permission for invite tracking, not a Phase 4 bot
   permission.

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
   private so only staff can see member details. After setting it, restart the
   bot once so startup seeding warms member caches and snapshots for that guild.

## Commands

`/logchannel` and `/settings` require the Manage Guild permission from the user
running the command; the bot does not need it in Phase 4. Manage Guild remains a
future bot permission for invite tracking. View Audit Log is required for kick,
ban, unban, and timeout attribution. Without it, bans and unbans still log with
an `Unknown` moderator, kicks cannot be distinguished and appear as leaves, and
timeout changes omit the `By` and reason lines. Audit reasons are copied into the
log channel, so channel visibility matters as much as View Audit Log.
`/logchannel set` warns when the bot cannot view the audit log.

| Command                                                                                        | Purpose                                         |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `/logchannel set channel:<#channel>`                                                           | Set the channel where member events are logged. |
| `/logchannel disable`                                                                          | Stop logging to the configured channel.         |
| `/logchannel test`                                                                             | Send a test message to the log channel.         |
| `/settings view`                                                                               | Show the current log settings.                  |
| `/settings toggle category:<joins\|leaves\|profile\|roles\|moderation\|boosts> enabled:<bool>` | Enable or disable logging for one category.     |
| `/settings bots enabled:<bool>`                                                                | Include or exclude bot activity in logs.        |
| `/settings enabled enabled:<bool>`                                                             | Turn all member logging on or off.              |

## Startup

On startup, the bot warms discord.js member and user caches and refreshes member
snapshots for guilds that have logging enabled and a log channel configured,
provided the guild is under the `SEED_MEMBER_LIMIT` cap (5000 default). This
keeps profile updates reliable after restarts. Guilds over the limit are skipped
with a warning and retain a first-update blind spot for profile, role, timeout,
boost, and screening events. Enabling a log channel after startup requires a
restart to warm that guild.

## Privacy

Member snapshots are stored only while logging is enabled; when it is disabled,
joins and leaves are not persisted, so tenure data may be stale after logging is
re-enabled. Profile snapshots are persisted; role, timeout, boost, screening,
and moderation changes are log-only. Audit logs are read on demand to attribute
kicks, bans, unbans, and timeouts and are not persisted. Audit reasons are copied
into the log channel, so its visibility matters as much as the bot's View Audit
Log permission. `/logchannel set` warns when `@everyone` can view the channel or
when the bot cannot view the audit log, so review broad role overrides as well
and keep the log channel private. Retention enforcement arrives in a later phase.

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

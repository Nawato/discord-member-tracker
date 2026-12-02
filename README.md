# discord-member-tracker

Discord bot that tracks member lifecycle events.

Status: Phase 5 — invite tracking.

Phase 5 logs joins, leaves, profile changes (nickname, username and global
display name, global and server avatar), role changes, timeout changes (applied
and removed), boost starts and ends, and the invite source on joins. Screening
completions follow the `joins` toggle. With View Audit Log, timeout entries also
include the moderator and reason, and kicks, bans, and unbans are attributed to
moderators. Without View Audit Log, bans and unbans still log with an `Unknown`
moderator, kicks cannot be distinguished from leaves, and timeout changes omit
the `By` and reason lines. With View Audit Log, ban and member leave events are
deduped so a ban produces one log; without it, a fast ban/leave race can log
both. Timeout expiry is inferred only when a later member update clears an
elapsed timeout; Discord does not emit a dedicated expiry event.

Invite tracking is approximate: the bot compares invite use counts before and
after a join. It requires the Guild Invites intent and the bot's Manage Guild
permission, and it is gated by the `invites` toggle. A cold or missing baseline,
a failed invite fetch, a vanity URL, or a single-use invite deleted before the
join is processed can show `Unknown`.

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
   **Server Members Intent** under Privileged Gateway Intents. The Guild Invites
   intent is enabled by the bot and needs no portal toggle.

5. Invite the bot with the `bot` and `applications.commands` scopes. Phase 5 bot
   permissions are View Channels, Send Messages, Embed Links, View Audit Log,
   and Manage Guild — permission integer `19616` (`19456` base + `128` View
   Audit Log + `32` Manage Guild). View Audit Log enables kick, ban, unban, and
   timeout attribution; without it those logs are less detailed. Manage Guild
   enables invite tracking but grants broad guild-management power; when invite
   tracking is skipped or disabled, use the least-privilege integer `19584`
   (base plus View Audit Log) instead. Without Manage Guild, joins show an
   `Unknown` invite. Manage Guild is also the user permission for `/logchannel`
   and `/settings`.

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
   bot once so startup seeding warms member caches and snapshots and syncs
   invites for that guild.

## Commands

`/logchannel` and `/settings` require the Manage Guild permission from the user
running the command. The bot needs View Audit Log for kick, ban, unban, and
timeout attribution, and Manage Guild for invite tracking. Without View Audit
Log, bans and unbans still log with an `Unknown` moderator, kicks cannot be
distinguished and appear as leaves, and timeout changes omit the `By` and reason
lines. Without Manage Guild, invite tracking is disabled and joins show an
`Unknown` invite. Audit reasons are copied into the log channel, so channel
visibility matters as much as View Audit Log. `/logchannel set` warns when the
bot cannot view the audit log, limiting kick/ban/unban/timeout attribution, or
lacks Manage Guild.

| Command                                                                                                   | Purpose                                         |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `/logchannel set channel:<#channel>`                                                                      | Set the channel where member events are logged. |
| `/logchannel disable`                                                                                     | Stop logging to the configured channel.         |
| `/logchannel test`                                                                                        | Send a test message to the log channel.         |
| `/settings view`                                                                                          | Show the current log settings.                  |
| `/settings toggle category:<joins\|leaves\|profile\|roles\|moderation\|invites\|boosts> enabled:<bool>` | Enable or disable logging for one category.     |
| `/settings bots enabled:<bool>`                                                                           | Include or exclude bot activity in logs.        |
| `/settings enabled enabled:<bool>`                                                                        | Turn all member logging on or off.              |

## Startup

On startup, the bot warms discord.js member and user caches and refreshes member
snapshots for guilds that have logging enabled and a log channel configured,
provided the guild is under the `SEED_MEMBER_LIMIT` cap (5000 default). Guilds
over the limit are skipped with a warning and retain a first-update blind spot
for profile, role, timeout, boost, and screening events. When invite logging is
enabled, startup also snapshots guild invites for guilds with logging and a log
channel configured, regardless of `SEED_MEMBER_LIMIT`, so join sources can be
resolved. Granting Manage Guild, setting a log channel, or enabling the
`invites` toggle after startup takes effect without a restart, but a restart is
recommended to avoid the first `Unknown` invite; member seeding also benefits
from a restart.

## Privacy

Member snapshots are stored only while logging is enabled; when it is disabled,
joins and leaves are not persisted, so tenure data may be stale after logging is
re-enabled. Profile snapshots are persisted; role, timeout, boost, screening,
and moderation changes are log-only. Invite tracking keeps invite codes, use
counts, and inviter names in memory only; the cache is rebuilt on startup and is
not persisted. Invite codes posted to the log channel can be reused by anyone
who can see them, so keep the channel private. Audit logs are read on demand to
attribute kicks, bans, unbans, and timeouts and are not persisted. Audit reasons
are copied into the log channel, so its visibility matters as much as the bot's
View Audit Log permission. `/logchannel set` warns when `@everyone` can view the
channel or when the bot cannot view the audit log for kick, ban, unban, and
timeout attribution or lacks Manage Guild, so review broad role overrides as
well. Retention enforcement arrives in a later phase.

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

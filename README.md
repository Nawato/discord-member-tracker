# discord-member-tracker

[![CI](https://github.com/Nawato/discord-member-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/Nawato/discord-member-tracker/actions/workflows/ci.yml)

A Discord bot that tracks member lifecycle events with private staff logs,
per-guild settings, SQLite history, retention, and backups.

## Features

- Join and leave embeds with account age, tenure, member count, and invite source
- Nickname, username, global display name, global avatar, and server avatar changes
- Role additions and removals, grouped into one update embed
- Timeout applied, removed, and observed-expiry tracking
- Kick, ban, and unban attribution with moderator and audit reason
- Boost start/end and membership screening completion
- Approximate invite-source tracking
- `/member info`, `/member history`, and `/member forget`
- Per-guild event history with configurable retention
- SQLite storage, owner-only database files, and online backups
- Docker, systemd, and free-panel deployment support

## Requirements

- Node.js 26 or newer
- A Discord application and bot token
- A persistent disk for SQLite

## Discord setup

1. Create an application at the
   [Discord Developer Portal](https://discord.com/developers/applications) and
   copy its **Application ID** and bot token.
2. Under **Bot → Privileged Gateway Intents**, enable **Server Members Intent**.
   The Guild Moderation and Guild Invites intents are non-privileged and do not
   need portal toggles.
3. Invite the bot with the `bot` and `applications.commands` scopes.
4. Grant these bot permissions:

   | Permission | Purpose |
   | --- | --- |
   | View Channels | Find the log channel |
   | Send Messages | Post logs |
   | Embed Links | Render rich embeds |
   | View Audit Log | Attribute kicks, bans, unbans, and timeouts |
   | Manage Guild | Read invites for invite tracking |

   **Permission integer: `19616`**

   Without invite tracking, use `19584` (View Audit Log only, no Manage Guild).
   Without audit attribution, use `19456` (base logging only). Manage Guild also
   grants broad server-management power; grant it only when invite tracking is
   wanted.

5. Create a private staff-only log channel and allow the bot to view and send
   there.

## Local setup

```sh
npm install
install -m 600 .env.example .env
```

Fill in `.env`:

```dotenv
DISCORD_TOKEN=your-bot-token
DISCORD_CLIENT_ID=your-application-id
DEV_GUILD_ID=your-test-server-id
DATABASE_PATH=./data/tracker.db
NODE_ENV=development
LOG_LEVEL=info
SEED_MEMBER_LIMIT=5000
```

`DEV_GUILD_ID` is optional. When set, commands are registered in that guild
immediately; otherwise they are global and may take up to an hour to appear.

Deploy the commands:

```sh
npm run commands:deploy
```

Start the bot:

```sh
npm run dev
```

In your server, run:

```text
/logchannel set channel:#member-logs
/settings view
```

Then restart the bot once so startup seeding warms member caches and invite
baselines for that guild.

## Configuration

| Variable | Required | Description |
| --- | --- | --- |
| `DISCORD_TOKEN` | Yes | Bot token |
| `DISCORD_CLIENT_ID` | Yes | Application ID |
| `DEV_GUILD_ID` | No | Guild-scoped command registration |
| `DATABASE_PATH` | No | SQLite path, default `./data/tracker.db` |
| `NODE_ENV` | No | `development`, `test`, or `production` |
| `LOG_LEVEL` | No | Pino log level, default `info` |
| `SEED_MEMBER_LIMIT` | No | Maximum members to seed per guild, default `5000` |

Keep the log channel private. It contains usernames, avatars, roles, moderation
reasons, and invite codes.

## Commands

Commands require **Manage Guild** from the user running them. They are
guild-only and reply ephemerally unless they are sending a test log.

| Command | Purpose |
| --- | --- |
| `/logchannel set channel:<#channel>` | Set the log channel |
| `/logchannel disable` | Stop logging |
| `/logchannel test` | Send a test embed |
| `/settings view` | Show logging settings |
| `/settings toggle category:<joins\|leaves\|profile\|roles\|moderation\|invites\|boosts> enabled:<bool>` | Toggle a category |
| `/settings bots enabled:<bool>` | Include or exclude bots |
| `/settings enabled enabled:<bool>` | Master logging switch |
| `/settings retention days:<0-365>` | Set snapshot/event retention; `0` keeps forever |
| `/member info user:<@user>` | Show live data with stored fallback |
| `/member history user:<@user> page:<integer>` | Show recent events, 10 per page |
| `/member forget user:<@user>` | Erase the member's data and anonymize moderator references |

## Behavior

- **Joins** include account age, member count, and the invite used when invite
  tracking is enabled.
- **Leaves** include tenure and roles. Kicks and bans are distinguished when
  audit attribution is available; otherwise a kick appears as a leave.
- **Profile updates** aggregate nickname, username, display name, avatar, roles,
  timeout, boost, and screening changes into one embed.
- **Timeout expiry** is inferred only when a later member update clears an
  elapsed timeout. Discord does not emit a dedicated expiry event.
- **Invite tracking** compares invite use counts before and after a join. Cold
  baselines, failed fetches, vanity URLs, and single-use invites deleted before
  processing show `Unknown`.
- **Audit attribution** requires View Audit Log. Without it, bans and unbans show
  an unknown moderator, kicks look like leaves, and timeout logs omit the actor
  and reason.
- **Bots** are excluded from logs by default.
- **Partial members** show `Unknown` roles rather than guessing.
- **One log channel per guild** with category toggles; per-category channels are
  not implemented.

## Data and retention

SQLite stores:

- Per-guild settings
- Current member snapshots
- Member event history

Snapshots are written only while logging is enabled. Event history records the
event type, time, actor, and a small bounded detail set; join events store no
username or invite code. Invite tracking keeps codes, use counts, and inviter
names in memory only.

Retention defaults to **90 days** per guild. Expired events are purged on
startup and every 24 hours. A departed member's snapshot is purged only when
`left_at` and all of their events are older than the cutoff. Synthetic
placeholder rows with no join, leave, or profile data are purged after their
events expire. Active and populated snapshots are retained; use
`/member forget` or a manual SQLite cleanup for immediate erasure.

`/member forget` deletes the member's snapshot and own events, then clears that
user's ID from the actor field of other members' history without deleting their
events. It leaves no tombstone. Backups taken before the erase retain the data
until pruned or deleted offsite.

## Startup

On startup the bot:

- Warms member caches and snapshots for enabled guilds with a log channel and a
  member count at or below `SEED_MEMBER_LIMIT`
- Snapshots invites for guilds with invite logging enabled
- Purges expired events and snapshots according to each guild's retention

Guilds above the seed limit keep a first-update blind spot for profile, role,
timeout, boost, and screening events. Enabling a log channel or invite logging
after startup works without a restart, but a restart is recommended to avoid the
first `Unknown` invite and to seed members.

## Deployment

### Wispbyte (free panel)

1. Create a **Node.js 26** server on the free plan.
2. Do not add an external database. SQLite is built into Node.
3. Link the GitHub repo or upload a ZIP excluding `node_modules`, `dist`, `data`,
   `backups`, and `.env`.
4. Set the startup command:

   ```sh
   npm ci && npm run build && npm start
   ```

5. Set environment variables in the panel:

   ```dotenv
   DISCORD_TOKEN=...
   DISCORD_CLIENT_ID=...
   DEV_GUILD_ID=...
   DATABASE_PATH=./data/tracker.db
   NODE_ENV=production
   LOG_LEVEL=info
   SEED_MEMBER_LIMIT=5000
   ```

6. Run `npm run commands:deploy` locally, start the server, then configure
   `/logchannel`. Restart once to seed.

Free panels typically allow one bot per server and require periodic login.
Keep your own database backups; panel storage is not a backup.

### systemd

Create `/etc/discord-member-tracker/env` with the bot token and client ID:

```sh
sudo install -d -m 700 /etc/discord-member-tracker
sudo install -m 600 /dev/null /etc/discord-member-tracker/env
sudoedit /etc/discord-member-tracker/env
```

```dotenv
DISCORD_TOKEN=...
DISCORD_CLIENT_ID=...
LOG_LEVEL=info
SEED_MEMBER_LIMIT=5000
```

Do not set `NODE_ENV` or `DATABASE_PATH` in this file; the unit supplies them.

Install Node.js 26, create the service account, and deploy:

```sh
sudo useradd --system --user-group --home /opt/discord-member-tracker --shell /usr/sbin/nologin discordbot
sudo git clone https://github.com/Nawato/discord-member-tracker.git /opt/discord-member-tracker
cd /opt/discord-member-tracker
sudo npm ci
sudo npm run build
sudo install -m 644 deploy/discord-member-tracker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now discord-member-tracker
```

The unit runs as `discordbot`, stores data in
`/var/lib/discord-member-tracker/tracker.db`, and uses basic systemd hardening.

```sh
sudo systemctl status discord-member-tracker
sudo journalctl -u discord-member-tracker -f
```

To update:

```sh
cd /opt/discord-member-tracker
sudo git pull
sudo npm ci
sudo npm run build
sudo systemctl restart discord-member-tracker
```

### Docker

```sh
docker build -t discord-member-tracker .
docker run -d --name discord-member-tracker --restart unless-stopped \
  --env-file /etc/discord-member-tracker/env \
  -v discord-member-tracker-data:/data \
  discord-member-tracker
```

The image runs as the non-root `node` user, sets `NODE_ENV=production` and
`DATABASE_PATH=/data/tracker.db`, and expects a persistent `/data` volume.

## Backups

`npm run backup` uses SQLite's online backup API:

```sh
npm run backup
```

The script reads `DATABASE_PATH` and writes
`backups/tracker-YYYY-MM-DD.sqlite`; set `BACKUP_DIR` to choose another
directory. New backup directories are created owner-only. Existing directories
are left unchanged and warned about if group/other access is present. Backups
are written atomically with mode `0600` and pruned after seven days.

Docker:

```sh
docker exec discord-member-tracker env BACKUP_DIR=/data/backups node dist/scripts/backup.js
docker cp discord-member-tracker:/data/backups/tracker-2026-12-02.sqlite .
```

Copy backups offsite. They contain member data and need the same access controls
and deletion schedule as the live database.

### Restore

Stop the bot, back up the current database, remove stale `-wal`/`-shm` files,
copy the chosen backup into place, and start the bot.

systemd:

```sh
sudo systemctl stop discord-member-tracker
sudo -u discordbot cp /var/lib/discord-member-tracker/tracker.db /var/lib/discord-member-tracker/tracker.db.before-restore
sudo -u discordbot cp /var/lib/discord-member-tracker/backups/tracker-2026-12-02.sqlite /var/lib/discord-member-tracker/tracker.db
sudo -u discordbot chmod 600 /var/lib/discord-member-tracker/tracker.db
sudo rm -f /var/lib/discord-member-tracker/tracker.db-wal /var/lib/discord-member-tracker/tracker.db-shm
sudo systemctl start discord-member-tracker
```

The bot applies pending migrations on startup and logs the schema version.

## Development

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run with watch mode |
| `npm run commands:deploy` | Register slash commands |
| `npm run backup` | Back up SQLite |
| `npm run build` | Compile to `dist/` |
| `npm start` | Run the compiled build |
| `npm run typecheck` | Type-check source and tests |
| `npm run lint` | Biome check |
| `npm run format` | Biome check and apply fixes |
| `npm test` | Run tests once |
| `npm run test:watch` | Run tests in watch mode |
| `npm run check` | Typecheck, lint, and test |

CI runs on Node 26 for every push and pull request: install, typecheck, lint,
tests, and production build.

## Security

- Never commit `.env` or a bot token.
- Keep the log channel private; it contains member and moderation data.
- Grant View Audit Log for attribution and Manage Guild only for invite tracking.
- Run the bot as an unprivileged user or container user.
- Keep the database and backups owner-only; encrypt offsite copies.
- Rotate the bot token immediately if it is exposed.

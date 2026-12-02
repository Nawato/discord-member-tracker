# discord-member-tracker

Discord bot that tracks member lifecycle events.

Status: Phases 6–8 complete — member data tools, retention, CI, deployment, and
backups.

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

Phase 6 adds `/member info`, `/member history`, and `/member forget` for live
and stored snapshots, event history, and erasure, plus per-guild retention.
Events older than `/settings retention days:<0-365>` are purged on startup and
every 24 hours; `0` keeps them forever. A departed member is purged only once
`left_at` is older than the cutoff and all of their events are older than the
cutoff, and the purge then deletes any remaining events through the database
cascade. Synthetic placeholder rows with no join time, no leave time, no
profile, and an expired `last_seen_at` are also purged when their events are
expired. Profile updates do not clear `left_at`; only a join or rejoin does.
Active and populated snapshots are retained. `/member forget` deletes the
member's own events and snapshot and anonymizes their moderator references in
other members' history. Retention defaults to 90 days.

Phase 7 adds GitHub Actions CI and deployment assets: a multi-stage Docker
image and a hardened systemd unit. CI runs typecheck, lint, tests, and the
production build on every push and pull request. Phase 8 adds online SQLite
backups through `node:sqlite`, seven-day local retention, and restore steps.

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
   `Unknown` invite. Manage Guild is also the user permission for `/logchannel`,
   `/settings`, and `/member`.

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

`/logchannel`, `/settings`, and `/member` require the Manage Guild permission
from the user running the command. The bot needs View Audit Log for kick, ban,
unban, and timeout attribution, and Manage Guild for invite tracking. Without
View Audit Log, bans and unbans still log with an `Unknown` moderator, kicks
cannot be distinguished and appear as leaves, and timeout changes omit the `By`
and reason lines. Without Manage Guild, invite tracking is disabled and joins
show an `Unknown` invite. Audit reasons are copied into the log channel, so
channel visibility matters as much as View Audit Log. `/logchannel set` warns
when the bot cannot view the audit log, limiting kick/ban/unban/timeout
attribution, or lacks Manage Guild.

| Command                                                                                                   | Purpose                                         |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `/logchannel set channel:<#channel>`                                                                      | Set the channel where member events are logged. |
| `/logchannel disable`                                                                                     | Stop logging to the configured channel.         |
| `/logchannel test`                                                                                        | Send a test message to the log channel.         |
| `/settings view`                                                                                          | Show the current log settings.                  |
| `/settings toggle category:<joins\|leaves\|profile\|roles\|moderation\|invites\|boosts> enabled:<bool>` | Enable or disable logging for one category.     |
| `/settings bots enabled:<bool>`                                                                           | Include or exclude bot activity in logs.        |
| `/settings enabled enabled:<bool>`                                                                        | Turn all member logging on or off.              |
| `/settings retention days:<0-365>`                                                                        | Set snapshot/event retention; `0` = forever     |
| `/member info user:<@user>`                                                                               | Show live member data with stored fallback.     |
| `/member history user:<@user> page:<integer>`                                                             | Show recent events, 10 per page.                |
| `/member forget user:<@user>`                                                                             | Erase data and anonymize moderator references.  |

Retention defaults to 90 days. `/member info` shows live guild data and falls
back to the stored snapshot when no live member is available; stored tenure is
a fallback only. `/member history` shows the event type, actor, reason or
timeout reason, changed categories or labels, avatar changes, and role counts.
`/member forget` permanently deletes that member's snapshot and own event
history for the server and clears that user's ID from the actor field of events
in other members' histories, preserving those events with an unknown moderator.
It does not write a tombstone: a backup taken before the erase still contains
the data until local retention prunes it or the offsite copy is deleted.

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
from a restart. On startup, and every 24 hours after that, the bot purges
expired stored events, departed-member snapshots, and synthetic placeholders
according to each guild's retention setting for every guild with stored
settings, including guilds the bot has left, and logs the deleted count when
anything is removed.

## Privacy

Member snapshots are stored only while logging is enabled; when it is disabled,
joins and leaves are not persisted, so tenure data may be stale after logging is
re-enabled. A snapshot stores the member's IDs, join and leave times, username,
global and server display names, avatar URL, bot flag, and last-seen time.

Event history stores the event type and time for each guild member. Join events
store no username or invite code. Leave events store only the role count.
Moderation events store the moderator ID, shown as a mention, and the audit
reason when available. Member update events store the changed categories
(nickname, server avatar, roles, timeout, boost, screening) plus the timeout
reason; the timeout actor is stored once as the event's moderator. Profile
events store the changed labels and whether the avatar changed. Invite tracking
keeps invite codes, use counts, and inviter names in memory only; the cache is
rebuilt on startup and is not persisted. Invite codes posted to the log channel
can be reused by anyone who can see them, so keep the channel private. Audit
logs are read on demand to attribute kicks, bans, unbans, and timeouts. Audit
reasons are copied into the log channel and stored in event history, so channel
visibility matters as much as the bot's View Audit Log
permission. `/logchannel set` warns when `@everyone` can view the channel or
when the bot cannot view the audit log for kick, ban, unban, and timeout
attribution or lacks Manage Guild, so review broad role overrides as well.

Retention defaults to 90 days per guild. Events older than the setting are
purged on startup and every 24 hours. A departed member is purged only once
`left_at` is older than the cutoff and all of their events are older than the
cutoff; the snapshot and any remaining events are then deleted through the
database cascade. Synthetic placeholder rows with no join time, no leave time,
no profile, and an expired `last_seen_at` are also purged when their events are
expired. Profile updates do not clear `left_at`; only a join or rejoin does.
Active members and populated snapshots are retained, including rows without
`left_at`, so remove them with `/member forget user:<@user>` or a manual SQLite
cleanup. `/settings retention days:0` keeps all data forever. `/member info`
uses live guild data and falls back to the stored snapshot; stored tenure is a
fallback only. `/member forget user:<@user>` immediately erases that member's
snapshot and own event history for the server, clears that user's ID from the
actor field of events in other members' histories without deleting those
events, and leaves no tombstone. `/settings view` shows the current retention
setting. Backups copy the full SQLite database, so they contain snapshot,
event, and settings data; backups are written owner-only, pruned locally after
seven days unless copied offsite, and offsite copies need the same access
controls and deletion schedule as the live database. A backup taken before a
`/member forget` still contains the member's data and moderation actions until
it is pruned or deleted offsite.

## Production

Run `npm ci`, `npm run build`, and `npm start`, and set `NODE_ENV=production` so
logs stay structured JSON. The SQLite file is created with owner-only
permissions; keep it on a persistent disk. CI runs `npm run check` and
`npm run build` on Node 26 for every push and pull request.

Deploy with systemd on a host or with Docker. Either way, keep the Discord token
in an environment file or secret store, never in the repository or image, and
keep the SQLite database on persistent storage.

### Environment file

Create `/etc/discord-member-tracker/env`:

```sh
sudo install -d -m 700 /etc/discord-member-tracker
sudo install -m 600 /dev/null /etc/discord-member-tracker/env
sudoedit /etc/discord-member-tracker/env
```

```dotenv
DISCORD_TOKEN=replace-with-discord-bot-token
DISCORD_CLIENT_ID=000000000000000000
LOG_LEVEL=info
SEED_MEMBER_LIMIT=5000
```

The systemd unit reads the file as root before dropping privileges, so
`root:root` with mode `0600` protects the token from the bot user and other
accounts. Do not set `NODE_ENV` or `DATABASE_PATH` in this file for systemd:
`EnvironmentFile=` values override the unit's `Environment=` entries, which
would move the database out of the writable state directory. Docker users can
pass the same file with `--env-file`.

### systemd

The unit runs from `/opt/discord-member-tracker` as `discordbot`, reads
`/etc/discord-member-tracker/env`, and stores the database at
`/var/lib/discord-member-tracker/tracker.db`. `StateDirectory` creates that
directory with mode `0700`, and the service is its only writer.
`ProtectSystem=strict` makes the rest of the filesystem read-only, while
`ReadWritePaths` keeps the state directory writable. `NoNewPrivileges`,
`ProtectHome`, and `PrivateTmp` round out the basic hardening.

Install Node.js 26, create the service account, and deploy:

```sh
sudo useradd --system --user-group --home /opt/discord-member-tracker --shell /usr/sbin/nologin discordbot
sudo git clone <repository-url> /opt/discord-member-tracker
cd /opt/discord-member-tracker
sudo npm ci
sudo npm run build
sudo install -m 644 deploy/discord-member-tracker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now discord-member-tracker
```

The service account only needs read and execute access to the code; build as
root or a deploy user. Register the slash commands once from a checkout with the
production credentials (`npm run commands:deploy`), following the Setup steps
above.

```sh
sudo systemctl status discord-member-tracker
sudo journalctl -u discord-member-tracker -f
sudo systemctl restart discord-member-tracker
```

To update, pull, rebuild, and restart. The database lives outside the checkout
and survives redeploys.

```sh
cd /opt/discord-member-tracker
sudo git pull
sudo npm ci
sudo npm run build
sudo systemctl restart discord-member-tracker
```

### Docker

The image builds with Node 26, installs production dependencies only in the
runtime stage, and runs as the unprivileged `node` user. It sets
`NODE_ENV=production` and `DATABASE_PATH=/data/tracker.db`; keep `/data` on a
volume.

```sh
docker build -t discord-member-tracker .
docker run -d --name discord-member-tracker --restart unless-stopped \
  --env-file /etc/discord-member-tracker/env \
  -v discord-member-tracker-data:/data \
  discord-member-tracker
```

The image sets `NODE_ENV` and `DATABASE_PATH`, so pass only the Discord
credentials and optional settings in the env file. If you prefer a bind mount,
the container user is uid/gid `1000`; create the directory for that owner, for
example `sudo install -d -o 1000 -g 1000 /srv/discord-member-tracker`, and mount
it with `-v /srv/discord-member-tracker:/data`.

```sh
docker logs -f discord-member-tracker
docker restart discord-member-tracker
```

To update, rebuild the image, remove the old container, and start a new one with
the same volume.

## Backups

`npm run backup` uses the SQLite online backup API, so it is safe while the bot
is running. The script reads `DATABASE_PATH` (default `./data/tracker.db`) and
writes `backups/tracker-YYYY-MM-DD.sqlite`; set `BACKUP_DIR` to choose another
directory. New backup directories are created with mode `0700`. An existing
directory is left unchanged; the script warns when group or others can access
it, so restrict it with `chmod 700` yourself. Temporary and final backup files
are written with mode `0600`; `backupDb` also applies an owner-only umask while
it runs, so library callers get private temp files and the caller's umask is
restored afterward. Each run prunes files matching `tracker-YYYY-MM-DD.sqlite`
older than seven days and never logs credentials.

For the systemd deployment, run the compiled script as `discordbot` and keep
backups in the state directory:

```sh
sudo -u discordbot env \
  DATABASE_PATH=/var/lib/discord-member-tracker/tracker.db \
  BACKUP_DIR=/var/lib/discord-member-tracker/backups \
  node /opt/discord-member-tracker/dist/scripts/backup.js
```

A daily cron entry can run the same command. Cron does not inherit the systemd
environment, so set the paths explicitly:

```cron
17 3 * * * root runuser -u discordbot -- env DATABASE_PATH=/var/lib/discord-member-tracker/tracker.db BACKUP_DIR=/var/lib/discord-member-tracker/backups /usr/bin/node /opt/discord-member-tracker/dist/scripts/backup.js
```

For Docker, back up into the data volume and copy the file out:

```sh
docker exec discord-member-tracker env BACKUP_DIR=/data/backups node dist/scripts/backup.js
docker cp discord-member-tracker:/data/backups/tracker-2026-12-02.sqlite .
```

Local retention removes backups after seven days, so copy them offsite — to
encrypted object storage or another host — before they expire. Offsite copies
contain member data and need the same access controls as the live database.

### Restore

Stop the bot before replacing the database. Copy the current database to
`tracker.db.before-restore`, then remove stale `-wal` and `-shm` sidecars so
SQLite does not replay old writes against the restored file. Keep the
before-restore copy until the restored bot starts cleanly.

systemd:

```sh
sudo systemctl stop discord-member-tracker
sudo -u discordbot cp /var/lib/discord-member-tracker/tracker.db /var/lib/discord-member-tracker/tracker.db.before-restore
sudo -u discordbot cp /var/lib/discord-member-tracker/backups/tracker-2026-12-02.sqlite /var/lib/discord-member-tracker/tracker.db
sudo -u discordbot chmod 600 /var/lib/discord-member-tracker/tracker.db
sudo rm -f /var/lib/discord-member-tracker/tracker.db-wal /var/lib/discord-member-tracker/tracker.db-shm
sudo systemctl start discord-member-tracker
```

Docker:

```sh
docker stop discord-member-tracker
docker run --rm --entrypoint sh \
  -v discord-member-tracker-data:/data \
  -v /srv/backups:/backups:ro \
  discord-member-tracker \
  -c 'cp /data/tracker.db /data/tracker.db.before-restore && rm -f /data/tracker.db-wal /data/tracker.db-shm && cp /backups/tracker-2026-12-02.sqlite /data/tracker.db && chmod 600 /data/tracker.db'
docker start discord-member-tracker
```

The bot applies any pending migrations on startup and logs the schema version.

## Scripts

| Command                   | Purpose                     |
| ------------------------- | --------------------------- |
| `npm run dev`             | Run with watch mode         |
| `npm run commands:deploy` | Register slash commands     |
| `npm run backup`          | Back up the SQLite database |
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
as the template. In production, keep the environment file `root:root` with mode
`0600`, run the bot as a dedicated unprivileged user or container user, and keep
the database and backups owner-only. Backups contain the same member data as the
live database; encrypt offsite copies and delete them on the same schedule as
the source data.

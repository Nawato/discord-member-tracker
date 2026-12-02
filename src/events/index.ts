import type { DatabaseSync } from 'node:sqlite';
import { type Client, Events } from 'discord.js';
import type { CommandDeps } from '../commands/index.js';
import { createEventRepo, type EventRepo } from '../db/repositories/events.js';
import { createMembersRepo, type MemberRepo } from '../db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../db/repositories/settings.js';
import { findAudit, findLeaveAction } from '../lib/audit.js';
import { createInviteTracker, type InviteTracker } from '../lib/invites.js';
import { checkChannel, sendLog } from '../lib/logChannel.js';
import type { Logger } from '../lib/logger.js';
import { purgeExpired } from '../services/retention.js';
import { handleInteraction } from './interactionCreate.js';
import { handleJoin, type TrackerDeps } from './join.js';
import { handleLeave } from './leave.js';
import { handleMemberUpdate } from './memberUpdate.js';
import { handleBan, handleUnban } from './moderation.js';
import { seedGuilds } from './seed.js';
import { handleUserUpdate } from './userUpdate.js';

const dayMs = 24 * 60 * 60 * 1000;

function logFailure(error: unknown, logger: Logger, event: string): void {
  logger.error({ err: error, event }, 'Event handler failed');
}

function purge(
  settings: SettingsRepo,
  events: EventRepo,
  members: MemberRepo,
  logger: Logger,
): void {
  try {
    const deleted = purgeExpired(settings, events, members, logger);
    if (deleted > 0) {
      logger.info({ deleted }, 'Purged expired member data');
    }
  } catch (error) {
    logger.error({ err: error }, 'Failed to purge expired member data');
  }
}

async function syncInvites(
  client: Client,
  settings: SettingsRepo,
  invites: InviteTracker,
  logger: Logger,
): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    try {
      const guildSettings = settings.get(guild.id);
      if (!guildSettings.enabled || !guildSettings.logChannelId || !guildSettings.logInvites) {
        continue;
      }
      await invites.sync(guild);
    } catch (error) {
      logger.error({ err: error, guildId: guild.id }, 'Failed to sync guild invites');
    }
  }
}

export function registerEvents(
  client: Client,
  db: DatabaseSync,
  logger: Logger,
  seedLimit: number,
): void {
  const settings = createSettingsRepo(db);
  const members = createMembersRepo(db);
  const events = createEventRepo(db);
  const invites = createInviteTracker(logger);

  const recentBans = new Map<string, number>();

  const trackerDeps: TrackerDeps = {
    settings,
    members,
    events,
    send: sendLog,
    logger,
    audit: findAudit,
    leaveAudit: findLeaveAction,
    recentBans,
    resolveInvite: (guild) => invites.resolve(guild),
  };
  const commandDeps: CommandDeps = {
    settings,
    members,
    events,
    logger,
    checkChannel,
    send: sendLog,
  };

  client.once(Events.ClientReady, () => {
    purge(settings, events, members, logger);
    setInterval(() => {
      purge(settings, events, members, logger);
    }, dayMs).unref();

    void seedGuilds(client, settings, members, seedLimit, logger).catch((error) => {
      logFailure(error, logger, Events.ClientReady);
    });
    void syncInvites(client, settings, invites, logger).catch((error) => {
      logFailure(error, logger, Events.ClientReady);
    });
  });

  client.on(Events.GuildMemberAdd, (member) => {
    void handleJoin(member, trackerDeps).catch((error) => {
      logFailure(error, logger, Events.GuildMemberAdd);
    });
  });

  client.on(Events.GuildMemberRemove, (member) => {
    void handleLeave(member, trackerDeps).catch((error) => {
      logFailure(error, logger, Events.GuildMemberRemove);
    });
  });

  client.on(Events.GuildBanAdd, (ban) => {
    void handleBan(ban, trackerDeps).catch((error) => {
      logFailure(error, logger, Events.GuildBanAdd);
    });
  });

  client.on(Events.GuildBanRemove, (ban) => {
    void handleUnban(ban, trackerDeps).catch((error) => {
      logFailure(error, logger, Events.GuildBanRemove);
    });
  });

  client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
    void handleMemberUpdate(oldMember, newMember, trackerDeps).catch((error) => {
      logFailure(error, logger, Events.GuildMemberUpdate);
    });
  });

  client.on(Events.UserUpdate, (oldUser, newUser) => {
    void handleUserUpdate(oldUser.partial ? null : oldUser, newUser, client, trackerDeps).catch(
      (error) => {
        logFailure(error, logger, Events.UserUpdate);
      },
    );
  });

  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, commandDeps).catch((error) => {
      logFailure(error, logger, Events.InteractionCreate);
    });
  });

  client.on(Events.InviteCreate, (invite) => {
    invites.create(invite);
  });

  client.on(Events.InviteDelete, (invite) => {
    invites.remove(invite);
  });
}

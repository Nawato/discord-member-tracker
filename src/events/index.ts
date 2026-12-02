import type { DatabaseSync } from 'node:sqlite';
import { type Client, Events } from 'discord.js';
import type { CommandDeps } from '../commands/index.js';
import { createMembersRepo } from '../db/repositories/members.js';
import { createSettingsRepo } from '../db/repositories/settings.js';
import { checkChannel, sendLog } from '../lib/logChannel.js';
import type { Logger } from '../lib/logger.js';
import { handleInteraction } from './interactionCreate.js';
import { handleJoin, type TrackerDeps } from './join.js';
import { handleLeave } from './leave.js';

function logFailure(error: unknown, logger: Logger, event: string): void {
  logger.error({ err: error, event }, 'Event handler failed');
}

export function registerEvents(client: Client, db: DatabaseSync, logger: Logger): void {
  const settings = createSettingsRepo(db);
  const members = createMembersRepo(db);

  const trackerDeps: TrackerDeps = { settings, members, send: sendLog, logger };
  const commandDeps: CommandDeps = { settings, logger, checkChannel, send: sendLog };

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

  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, commandDeps).catch((error) => {
      logFailure(error, logger, Events.InteractionCreate);
    });
  });
}

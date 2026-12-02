import type { Client } from 'discord.js';
import type { MemberRepo, MemberSnapshot } from '../db/repositories/members.js';
import type { SettingsRepo } from '../db/repositories/settings.js';
import type { Logger } from '../lib/logger.js';

export async function seedGuilds(
  client: Client,
  settings: SettingsRepo,
  members: MemberRepo,
  limit: number,
  logger: Logger,
): Promise<void> {
  for (const guild of client.guilds.cache.values()) {
    try {
      const guildSettings = settings.get(guild.id);
      if (!guildSettings.enabled || !guildSettings.logChannelId) {
        continue;
      }

      if (guild.memberCount > limit) {
        logger.warn(
          { guildId: guild.id, memberCount: guild.memberCount, limit },
          'Skipping member seed: guild exceeds limit',
        );
        continue;
      }

      const fetched = await guild.members.fetch();
      if (fetched.size > limit) {
        logger.warn(
          { guildId: guild.id, memberCount: fetched.size, limit },
          'Skipping member seed: guild exceeds limit',
        );
        continue;
      }

      const lastSeenAt = new Date().toISOString();

      for (const member of fetched.values()) {
        if (!guild.members.cache.has(member.user.id)) {
          continue;
        }

        const snapshot: MemberSnapshot = {
          guildId: guild.id,
          userId: member.user.id,
          joinedAt: member.joinedAt?.toISOString() ?? null,
          leftAt: null,
          username: member.user.username,
          globalName: member.user.globalName,
          displayName: member.displayName,
          avatarUrl: member.displayAvatarURL({ extension: 'png', size: 128 }),
          isBot: member.user.bot,
          lastSeenAt,
        };
        members.upsert(snapshot);
      }
    } catch (error) {
      logger.error({ err: error, guildId: guild.id }, 'Failed to seed guild members');
    }
  }
}

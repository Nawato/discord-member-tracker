import type { EventRepo } from '../db/repositories/events.js';
import type { MemberRepo } from '../db/repositories/members.js';
import type { SettingsRepo } from '../db/repositories/settings.js';
import type { Logger } from '../lib/logger.js';

const dayMs = 24 * 60 * 60 * 1000;

/**
 * Purges expired member data for every guild with stored settings, including
 * guilds the bot has left. Events older than the retention cutoff are deleted.
 * A departed member whose `left_at` is older than the cutoff is purged only
 * when all of their events are expired, so the cascade cannot remove retained
 * history. Synthetic placeholders (`left_at` and every profile field NULL) with
 * an expired `last_seen_at` are purged the same way. Active members are
 * retained; use `/member forget` for them.
 *
 * Returns the total rows removed by all purges; events removed by the member
 * cascade are not counted. A failure in one guild is logged and skipped so the
 * remaining guilds are still purged.
 */
export function purgeExpired(
  settings: SettingsRepo,
  events: EventRepo,
  members: MemberRepo,
  logger?: Logger,
  now: Date = new Date(),
): number {
  let deleted = 0;

  for (const guildId of settings.listGuildIds()) {
    try {
      const { retentionDays } = settings.get(guildId);
      if (retentionDays <= 0) {
        continue;
      }

      const cutoff = new Date(now.getTime() - retentionDays * dayMs).toISOString();
      deleted += events.purgeBefore(guildId, cutoff);
      deleted += members.purgeLeftBefore(guildId, cutoff);
      deleted += members.purgePlaceholders?.(guildId, cutoff) ?? 0;
    } catch (error) {
      logger?.error({ err: error, guildId }, 'Failed to purge expired guild data');
      // Keep purging other guilds; the next run retries this one.
    }
  }

  return deleted;
}

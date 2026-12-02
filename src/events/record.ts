import type { TrackerDeps } from './join.js';

export function record(
  deps: TrackerDeps,
  guildId: string,
  userId: string,
  type: string,
  details: Record<string, unknown>,
  actorId?: string | null,
  at?: Date,
): void {
  if (!deps.events) {
    return;
  }

  try {
    deps.members.ensure(guildId, userId);
    deps.events.add({
      guildId,
      userId,
      type,
      occurredAt: (at ?? new Date()).toISOString(),
      actorId: actorId ?? null,
      details,
    });
  } catch (error) {
    deps.logger.error({ err: error, guildId, userId }, 'Failed to record member event');
  }
}

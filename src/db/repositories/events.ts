import type { DatabaseSync } from 'node:sqlite';

export type MemberEvent = {
  id: number;
  guildId: string;
  userId: string;
  type: string;
  occurredAt: string;
  actorId: string | null;
  details: Record<string, unknown>;
};

export type EventInput = Omit<MemberEvent, 'id'>;

export type EventRepo = {
  add(event: EventInput): void;
  list(guildId: string, userId: string, limit: number, offset: number): MemberEvent[];
  count(guildId: string, userId: string): number;
  purgeBefore(guildId: string, cutoff: string): number;
  purgeUser(guildId: string, userId: string): void;
  scrubActor(guildId: string, userId: string): number;
};

type EventRow = {
  id: number;
  guild_id: string;
  user_id: string;
  type: string;
  occurred_at: string;
  actor_id: string | null;
  details_json: string;
};

function parseDetails(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  } catch {
    // Malformed details are treated as empty.
  }
  return {};
}

function clampCount(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.trunc(value));
}

function toEvent(row: EventRow): MemberEvent {
  return {
    id: row.id,
    guildId: row.guild_id,
    userId: row.user_id,
    type: row.type,
    occurredAt: row.occurred_at,
    actorId: row.actor_id,
    details: parseDetails(row.details_json),
  };
}

export function createEventRepo(db: DatabaseSync): EventRepo {
  const insert = db.prepare(`
    INSERT INTO member_events (guild_id, user_id, type, occurred_at, actor_id, details_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const select = db.prepare(`
    SELECT id, guild_id, user_id, type, occurred_at, actor_id, details_json
    FROM member_events
    WHERE guild_id = ? AND user_id = ?
    ORDER BY occurred_at DESC, id DESC
    LIMIT ? OFFSET ?
  `);
  const countRows = db.prepare(`
    SELECT COUNT(*) AS count
    FROM member_events
    WHERE guild_id = ? AND user_id = ?
  `);
  const deleteBefore = db.prepare(`
    DELETE FROM member_events
    WHERE guild_id = ? AND occurred_at < ?
  `);
  const deleteUser = db.prepare(`
    DELETE FROM member_events
    WHERE guild_id = ? AND user_id = ?
  `);
  const clearActor = db.prepare(`
    UPDATE member_events
    SET actor_id = NULL
    WHERE guild_id = ? AND actor_id = ?
  `);

  return {
    add(event) {
      insert.run(
        event.guildId,
        event.userId,
        event.type,
        event.occurredAt,
        event.actorId,
        JSON.stringify(event.details),
      );
    },
    list(guildId, userId, limit, offset) {
      const rows = select.all(guildId, userId, clampCount(limit), clampCount(offset)) as EventRow[];
      return rows.map(toEvent);
    },
    count(guildId, userId) {
      const row = countRows.get(guildId, userId) as { count: number } | undefined;
      return Number(row?.count ?? 0);
    },
    purgeBefore(guildId, cutoff) {
      return Number(deleteBefore.run(guildId, cutoff).changes);
    },
    purgeUser(guildId, userId) {
      deleteUser.run(guildId, userId);
    },
    scrubActor(guildId, userId) {
      return Number(clearActor.run(guildId, userId).changes);
    },
  };
}

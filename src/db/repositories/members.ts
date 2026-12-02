import type { DatabaseSync } from 'node:sqlite';

export type MemberSnapshot = {
  guildId: string;
  userId: string;
  joinedAt: string | null;
  leftAt: string | null;
  username: string | null;
  globalName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  isBot: boolean;
  lastSeenAt: string;
};

export type ProfileUpdate = {
  username: string | null;
  globalName: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  lastSeenAt: string;
};

export type MemberRepo = {
  upsert(member: MemberSnapshot): void;
  updateProfile(guildId: string, userId: string, profile: ProfileUpdate): void;
  ensure(guildId: string, userId: string): void;
  delete(guildId: string, userId: string): void;
  purgeLeftBefore(guildId: string, cutoff: string): number;
  purgePlaceholders?(guildId: string, cutoff: string): number;
  get(guildId: string, userId: string): MemberSnapshot | undefined;
};

type MemberRow = {
  guild_id: string;
  user_id: string;
  joined_at: string | null;
  left_at: string | null;
  username: string | null;
  global_name: string | null;
  display_name: string | null;
  avatar_url: string | null;
  is_bot: number;
  last_seen_at: string;
};

function toSnapshot(row: MemberRow): MemberSnapshot {
  return {
    guildId: row.guild_id,
    userId: row.user_id,
    joinedAt: row.joined_at,
    leftAt: row.left_at,
    username: row.username,
    globalName: row.global_name,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    isBot: row.is_bot !== 0,
    lastSeenAt: row.last_seen_at,
  };
}

export function createMembersRepo(db: DatabaseSync): MemberRepo {
  const upsertMember = db.prepare(`
    INSERT INTO members (
      guild_id,
      user_id,
      joined_at,
      left_at,
      username,
      global_name,
      display_name,
      avatar_url,
      is_bot,
      last_seen_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (guild_id, user_id) DO UPDATE SET
      joined_at = COALESCE(excluded.joined_at, members.joined_at),
      left_at = excluded.left_at,
      username = excluded.username,
      global_name = excluded.global_name,
      display_name = excluded.display_name,
      avatar_url = excluded.avatar_url,
      is_bot = excluded.is_bot,
      last_seen_at = excluded.last_seen_at
  `);
  const updateProfile = db.prepare(`
    UPDATE members
    SET
      username = ?,
      global_name = ?,
      display_name = ?,
      avatar_url = ?,
      last_seen_at = ?
    WHERE guild_id = ? AND user_id = ?
  `);
  const insertMember = db.prepare(`
    INSERT INTO members (
      guild_id,
      user_id,
      joined_at,
      left_at,
      username,
      global_name,
      display_name,
      avatar_url,
      is_bot,
      last_seen_at
    )
    VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, NULL, 0, ?)
    ON CONFLICT (guild_id, user_id) DO NOTHING
  `);
  const deleteMember = db.prepare(`
    DELETE FROM members
    WHERE guild_id = ? AND user_id = ?
  `);
  const purgeLeft = db.prepare(`
    DELETE FROM members
    WHERE guild_id = ?
      AND left_at IS NOT NULL
      AND left_at < ?
      AND NOT EXISTS (
        SELECT 1
        FROM member_events
        WHERE member_events.guild_id = members.guild_id
          AND member_events.user_id = members.user_id
          AND member_events.occurred_at >= ?
      )
  `);
  const purgePlaceholders = db.prepare(`
    DELETE FROM members
    WHERE guild_id = ?
      AND joined_at IS NULL
      AND left_at IS NULL
      AND username IS NULL
      AND global_name IS NULL
      AND display_name IS NULL
      AND avatar_url IS NULL
      AND last_seen_at < ?
      AND NOT EXISTS (
        SELECT 1
        FROM member_events
        WHERE member_events.guild_id = members.guild_id
          AND member_events.user_id = members.user_id
          AND member_events.occurred_at >= ?
      )
  `);
  const select = db.prepare(`
    SELECT
      guild_id,
      user_id,
      joined_at,
      left_at,
      username,
      global_name,
      display_name,
      avatar_url,
      is_bot,
      last_seen_at
    FROM members
    WHERE guild_id = ? AND user_id = ?
  `);

  return {
    upsert(member) {
      upsertMember.run(
        member.guildId,
        member.userId,
        member.joinedAt,
        member.leftAt,
        member.username,
        member.globalName,
        member.displayName,
        member.avatarUrl,
        member.isBot ? 1 : 0,
        member.lastSeenAt,
      );
    },
    updateProfile(guildId, userId, profile) {
      updateProfile.run(
        profile.username,
        profile.globalName,
        profile.displayName,
        profile.avatarUrl,
        profile.lastSeenAt,
        guildId,
        userId,
      );
    },
    ensure(guildId, userId) {
      insertMember.run(guildId, userId, new Date().toISOString());
    },
    delete(guildId, userId) {
      deleteMember.run(guildId, userId);
    },
    purgeLeftBefore(guildId, cutoff) {
      return Number(purgeLeft.run(guildId, cutoff, cutoff).changes);
    },
    purgePlaceholders(guildId, cutoff) {
      return Number(purgePlaceholders.run(guildId, cutoff, cutoff).changes);
    },
    get(guildId, userId) {
      const row = select.get(guildId, userId) as MemberRow | undefined;
      return row ? toSnapshot(row) : undefined;
    },
  };
}

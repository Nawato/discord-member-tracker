import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventRepo } from '../src/db/repositories/events.js';
import {
  createMembersRepo,
  type MemberRepo,
  type MemberSnapshot,
  type ProfileUpdate,
} from '../src/db/repositories/members.js';
import { openTestDb } from './helpers/db.js';

const base: MemberSnapshot = {
  guildId: 'guild-1',
  userId: 'user-1',
  joinedAt: '2026-01-01T00:00:00.000Z',
  leftAt: null,
  username: 'user',
  globalName: 'User',
  displayName: 'User',
  avatarUrl: 'https://cdn.example/avatar.png',
  isBot: false,
  lastSeenAt: '2026-01-01T00:00:00.000Z',
};

function buildMember(overrides: Partial<MemberSnapshot> = {}): MemberSnapshot {
  return { ...base, ...overrides };
}

const profile: ProfileUpdate = {
  username: 'new-name',
  globalName: 'New Global',
  displayName: 'New Display',
  avatarUrl: 'https://cdn.example/new.png',
  lastSeenAt: '2026-02-01T00:00:00.000Z',
};

function buildProfile(overrides: Partial<ProfileUpdate> = {}): ProfileUpdate {
  return { ...profile, ...overrides };
}

describe('members', () => {
  let db: DatabaseSync;
  let repo: MemberRepo;

  beforeEach(() => {
    db = openTestDb();
    repo = createMembersRepo(db);
  });

  afterEach(() => {
    vi.useRealTimers();
    db.close();
  });

  it('should insert and read member', () => {
    const member = buildMember();

    repo.upsert(member);

    expect(repo.get(member.guildId, member.userId)).toEqual(member);
  });

  it('should preserve joinedAt on leave', () => {
    repo.upsert(buildMember());
    repo.upsert(
      buildMember({
        joinedAt: null,
        leftAt: '2026-01-02T00:00:00.000Z',
        lastSeenAt: '2026-01-02T00:00:00.000Z',
      }),
    );

    const member = repo.get(base.guildId, base.userId);
    expect(member?.joinedAt).toBe(base.joinedAt);
    expect(member?.leftAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('should reset joinedAt on rejoin', () => {
    repo.upsert(buildMember({ leftAt: '2026-01-02T00:00:00.000Z' }));
    repo.upsert(
      buildMember({
        joinedAt: '2026-03-01T00:00:00.000Z',
        leftAt: null,
        lastSeenAt: '2026-03-01T00:00:00.000Z',
      }),
    );

    const member = repo.get(base.guildId, base.userId);
    expect(member?.joinedAt).toBe('2026-03-01T00:00:00.000Z');
    expect(member?.leftAt).toBeNull();
  });

  it('should set left_at', () => {
    repo.upsert(buildMember());
    repo.upsert(
      buildMember({
        leftAt: '2026-01-02T00:00:00.000Z',
        lastSeenAt: '2026-01-02T00:00:00.000Z',
      }),
    );

    expect(repo.get(base.guildId, base.userId)?.leftAt).toBe('2026-01-02T00:00:00.000Z');
  });

  it('should update profile fields', () => {
    repo.upsert(buildMember());
    repo.upsert(
      buildMember({
        username: 'new-name',
        globalName: 'New Global',
        displayName: 'New Display',
        avatarUrl: 'https://cdn.example/new.png',
      }),
    );

    expect(repo.get(base.guildId, base.userId)).toMatchObject({
      username: 'new-name',
      globalName: 'New Global',
      displayName: 'New Display',
      avatarUrl: 'https://cdn.example/new.png',
    });
  });

  it('should update profile fields via updateProfile', () => {
    repo.upsert(buildMember());

    repo.updateProfile(base.guildId, base.userId, buildProfile());

    expect(repo.get(base.guildId, base.userId)).toMatchObject({
      username: 'new-name',
      globalName: 'New Global',
      displayName: 'New Display',
      avatarUrl: 'https://cdn.example/new.png',
      lastSeenAt: '2026-02-01T00:00:00.000Z',
    });
  });

  it('should preserve leftAt on profile update', () => {
    repo.upsert(buildMember({ leftAt: '2026-01-02T00:00:00.000Z', isBot: true }));

    repo.updateProfile(base.guildId, base.userId, buildProfile());

    const member = repo.get(base.guildId, base.userId);
    expect(member?.joinedAt).toBe(base.joinedAt);
    expect(member?.leftAt).toBe('2026-01-02T00:00:00.000Z');
    expect(member?.isBot).toBe(true);
  });

  it('should ignore profile update for unknown member', () => {
    repo.updateProfile(base.guildId, 'missing', buildProfile());

    expect(repo.get(base.guildId, 'missing')).toBeUndefined();
  });

  it('should store null profile values', () => {
    repo.upsert(buildMember());

    repo.updateProfile(
      base.guildId,
      base.userId,
      buildProfile({
        username: null,
        globalName: null,
        displayName: null,
        avatarUrl: null,
      }),
    );

    expect(repo.get(base.guildId, base.userId)).toMatchObject({
      username: null,
      globalName: null,
      displayName: null,
      avatarUrl: null,
      lastSeenAt: '2026-02-01T00:00:00.000Z',
    });
  });

  it('should map bot flag to integer', () => {
    repo.upsert(buildMember({ isBot: true }));

    const bot = db
      .prepare('SELECT is_bot FROM members WHERE guild_id = ? AND user_id = ?')
      .get(base.guildId, base.userId);
    expect(bot?.is_bot).toBe(1);
    expect(repo.get(base.guildId, base.userId)?.isBot).toBe(true);

    repo.upsert(buildMember({ isBot: false }));

    const human = db
      .prepare('SELECT is_bot FROM members WHERE guild_id = ? AND user_id = ?')
      .get(base.guildId, base.userId);
    expect(human?.is_bot).toBe(0);
    expect(repo.get(base.guildId, base.userId)?.isBot).toBe(false);
  });

  it('should return undefined for unknown member', () => {
    expect(repo.get(base.guildId, 'missing')).toBeUndefined();
  });

  it('should insert a minimal row via ensure', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'));

    repo.ensure(base.guildId, base.userId);

    expect(repo.get(base.guildId, base.userId)).toEqual({
      guildId: base.guildId,
      userId: base.userId,
      joinedAt: null,
      leftAt: null,
      username: null,
      globalName: null,
      displayName: null,
      avatarUrl: null,
      isBot: false,
      lastSeenAt: '2026-02-01T00:00:00.000Z',
    });
  });

  it('should not overwrite an existing member via ensure', () => {
    repo.upsert(buildMember({ leftAt: '2026-01-02T00:00:00.000Z', isBot: true }));

    repo.ensure(base.guildId, base.userId);

    expect(repo.get(base.guildId, base.userId)).toMatchObject({
      joinedAt: base.joinedAt,
      leftAt: '2026-01-02T00:00:00.000Z',
      username: base.username,
      isBot: true,
      lastSeenAt: base.lastSeenAt,
    });
  });

  it('should delete a member and cascade events', () => {
    const events = createEventRepo(db);
    repo.upsert(buildMember());
    events.add({
      guildId: base.guildId,
      userId: base.userId,
      type: 'join',
      occurredAt: '2026-01-01T00:00:00.000Z',
      actorId: null,
      details: {},
    });

    repo.delete(base.guildId, base.userId);

    expect(repo.get(base.guildId, base.userId)).toBeUndefined();
    expect(events.count(base.guildId, base.userId)).toBe(0);
  });

  it('should purge left members before cutoff', () => {
    const cutoff = '2026-02-01T00:00:00.000Z';
    repo.upsert(buildMember({ userId: 'expired', leftAt: '2026-01-31T00:00:00.000Z' }));
    repo.upsert(buildMember({ userId: 'boundary', leftAt: cutoff }));
    repo.upsert(buildMember({ userId: 'active', leftAt: null }));
    repo.upsert(
      buildMember({
        guildId: 'guild-2',
        userId: 'other-guild',
        leftAt: '2026-01-31T00:00:00.000Z',
      }),
    );

    expect(repo.purgeLeftBefore(base.guildId, cutoff)).toBe(1);
    expect(repo.get(base.guildId, 'expired')).toBeUndefined();
    expect(repo.get(base.guildId, 'boundary')).toBeDefined();
    expect(repo.get(base.guildId, 'active')).toBeDefined();
    expect(repo.get('guild-2', 'other-guild')).toBeDefined();
  });

  it('should retain departed members with recent events', () => {
    const cutoff = '2026-02-01T00:00:00.000Z';
    const events = createEventRepo(db);
    repo.upsert(buildMember({ userId: 'recent', leftAt: '2026-01-01T00:00:00.000Z' }));
    events.add({
      guildId: base.guildId,
      userId: 'recent',
      type: 'leave',
      occurredAt: cutoff,
      actorId: null,
      details: {},
    });

    expect(repo.purgeLeftBefore(base.guildId, cutoff)).toBe(0);
    expect(repo.get(base.guildId, 'recent')).toBeDefined();
    expect(events.count(base.guildId, 'recent')).toBe(1);
  });

  it('should cascade only when all events expired', () => {
    const cutoff = '2026-02-01T00:00:00.000Z';
    const events = createEventRepo(db);
    repo.upsert(buildMember({ userId: 'expired', leftAt: '2026-01-01T00:00:00.000Z' }));
    events.add({
      guildId: base.guildId,
      userId: 'expired',
      type: 'join',
      occurredAt: '2026-01-15T00:00:00.000Z',
      actorId: null,
      details: {},
    });
    repo.upsert(buildMember({ userId: 'retained', leftAt: '2026-01-01T00:00:00.000Z' }));
    events.add({
      guildId: base.guildId,
      userId: 'retained',
      type: 'join',
      occurredAt: '2026-02-02T00:00:00.000Z',
      actorId: null,
      details: {},
    });

    expect(repo.purgeLeftBefore(base.guildId, cutoff)).toBe(1);
    expect(repo.get(base.guildId, 'expired')).toBeUndefined();
    expect(events.count(base.guildId, 'expired')).toBe(0);
    expect(repo.get(base.guildId, 'retained')).toBeDefined();
    expect(events.count(base.guildId, 'retained')).toBe(1);
  });

  it('should purge placeholders before cutoff', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    repo.ensure(base.guildId, 'placeholder');

    const cutoff = '2026-02-01T00:00:00.000Z';
    expect(repo.purgePlaceholders?.(base.guildId, cutoff)).toBe(1);
    expect(repo.get(base.guildId, 'placeholder')).toBeUndefined();
  });

  it('should keep placeholders with recent events', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    const events = createEventRepo(db);
    repo.ensure(base.guildId, 'placeholder');
    events.add({
      guildId: base.guildId,
      userId: 'placeholder',
      type: 'ban',
      occurredAt: '2026-02-01T00:00:00.000Z',
      actorId: null,
      details: {},
    });

    const cutoff = '2026-02-01T00:00:00.000Z';
    expect(repo.purgePlaceholders?.(base.guildId, cutoff)).toBe(0);
    expect(repo.get(base.guildId, 'placeholder')).toBeDefined();
  });

  it('should retain profile-null members with joinedAt', () => {
    const cutoff = '2026-02-01T00:00:00.000Z';
    repo.upsert(
      buildMember({
        userId: 'quiet',
        joinedAt: '2026-01-01T00:00:00.000Z',
        leftAt: null,
        username: null,
        globalName: null,
        displayName: null,
        avatarUrl: null,
        lastSeenAt: '2026-01-01T00:00:00.000Z',
      }),
    );

    expect(repo.purgePlaceholders?.(base.guildId, cutoff)).toBe(0);
    expect(repo.get(base.guildId, 'quiet')).toBeDefined();
  });

  it('should retain active members with profile', () => {
    const cutoff = '2026-02-01T00:00:00.000Z';
    repo.upsert(buildMember({ lastSeenAt: '2026-01-01T00:00:00.000Z' }));

    expect(repo.purgePlaceholders?.(base.guildId, cutoff)).toBe(0);
    expect(repo.get(base.guildId, base.userId)).toBeDefined();
  });
});

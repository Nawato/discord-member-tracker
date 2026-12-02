import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

  it('should keep join and leave times on profile update', () => {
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
});

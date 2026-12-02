import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import { createMembersRepo, type MemberRepo } from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import type { Logger } from '../src/lib/logger.js';
import { purgeExpired } from '../src/services/retention.js';
import { openTestDb } from './helpers/db.js';

const now = new Date('2026-03-01T00:00:00.000Z');
const dayMs = 24 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(now.getTime() - days * dayMs).toISOString();
}

describe('retention', () => {
  let db: DatabaseSync;
  let settings: SettingsRepo;
  let events: EventRepo;
  let members: MemberRepo;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    db = openTestDb();
    settings = createSettingsRepo(db);
    events = createEventRepo(db);
    members = createMembersRepo(db);
  });

  afterEach(() => {
    vi.useRealTimers();
    db.close();
  });

  function addMember(guildId: string, userId = 'user-1', leftAt: string | null = null): void {
    members.upsert({
      guildId,
      userId,
      joinedAt: null,
      leftAt,
      username: null,
      globalName: null,
      displayName: null,
      avatarUrl: null,
      isBot: false,
      lastSeenAt: now.toISOString(),
    });
  }

  function addEvent(guildId: string, occurredAt: string, type = 'join', userId = 'user-1'): void {
    members.ensure(guildId, userId);
    events.add({
      guildId,
      userId,
      type,
      occurredAt,
      actorId: null,
      details: {},
    });
  }

  it('should purge expired events', () => {
    settings.setRetention('guild-1', 30);
    addEvent('guild-1', daysAgo(31), 'expired');
    addEvent('guild-1', daysAgo(30), 'boundary');
    addEvent('guild-1', daysAgo(29), 'recent');

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(1);
    expect(events.count('guild-1', 'user-1')).toBe(2);
    expect(events.list('guild-1', 'user-1', 10, 0).map((event) => event.type)).toEqual([
      'recent',
      'boundary',
    ]);
  });

  it('should purge departed guilds', () => {
    settings.setRetention('guild-departed', 30);
    addEvent('guild-departed', daysAgo(31));
    addEvent('guild-unconfigured', daysAgo(31));

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(1);
    expect(events.count('guild-departed', 'user-1')).toBe(0);
    expect(events.count('guild-unconfigured', 'user-1')).toBe(1);
  });

  it('should skip zero retention', () => {
    settings.setRetention('guild-1', 0);
    addEvent('guild-1', daysAgo(3650));
    addMember('guild-1', 'left-user', daysAgo(3650));

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(0);
    expect(events.count('guild-1', 'user-1')).toBe(1);
    expect(members.get('guild-1', 'left-user')).toBeDefined();
  });

  it('should use per-guild retention', () => {
    settings.setRetention('guild-short', 7);
    settings.setRetention('guild-long', 90);
    addEvent('guild-short', daysAgo(8));
    addEvent('guild-long', daysAgo(8));

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(1);
    expect(events.count('guild-short', 'user-1')).toBe(0);
    expect(events.count('guild-long', 'user-1')).toBe(1);
  });

  it('should purge left members before cutoff', () => {
    settings.setRetention('guild-1', 30);
    addMember('guild-1', 'expired', daysAgo(31));
    addMember('guild-1', 'boundary', daysAgo(30));
    addMember('guild-1', 'active');

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(1);
    expect(members.get('guild-1', 'expired')).toBeUndefined();
    expect(members.get('guild-1', 'boundary')).toBeDefined();
    expect(members.get('guild-1', 'active')).toBeDefined();
  });

  it('should keep active members and fresh placeholders', () => {
    settings.setRetention('guild-1', 30);
    addMember('guild-1', 'active');
    members.ensure('guild-1', 'placeholder');
    addEvent('guild-1', daysAgo(31), 'join', 'active');
    addEvent('guild-1', daysAgo(31), 'ban', 'placeholder');

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(2);
    expect(members.get('guild-1', 'active')).toBeDefined();
    expect(members.get('guild-1', 'placeholder')).toBeDefined();
  });

  it('should retain departed members with newer events', () => {
    settings.setRetention('guild-1', 30);
    addMember('guild-1', 'left-user', daysAgo(31));
    addEvent('guild-1', daysAgo(40), 'join', 'left-user');
    addEvent('guild-1', daysAgo(1), 'leave', 'left-user');

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(1);
    expect(members.get('guild-1', 'left-user')).toBeDefined();
    expect(events.count('guild-1', 'left-user')).toBe(1);
    expect(events.list('guild-1', 'left-user', 10, 0)[0]?.type).toBe('leave');
  });

  it('should cascade when all events expired', () => {
    settings.setRetention('guild-1', 30);
    addMember('guild-1', 'left-user', daysAgo(31));
    addEvent('guild-1', daysAgo(40), 'join', 'left-user');
    addEvent('guild-1', daysAgo(31), 'leave', 'left-user');
    expect(events.count('guild-1', 'left-user')).toBe(2);

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(3);
    expect(members.get('guild-1', 'left-user')).toBeUndefined();
    expect(events.count('guild-1', 'left-user')).toBe(0);
  });

  it('should purge expired placeholders', () => {
    settings.setRetention('guild-1', 30);
    vi.setSystemTime(new Date(daysAgo(31)));
    members.ensure('guild-1', 'placeholder');
    vi.setSystemTime(now);

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(1);
    expect(members.get('guild-1', 'placeholder')).toBeUndefined();
  });

  it('should retain profile-null members with joinedAt', () => {
    settings.setRetention('guild-1', 30);
    members.upsert({
      guildId: 'guild-1',
      userId: 'quiet',
      joinedAt: daysAgo(60),
      leftAt: null,
      username: null,
      globalName: null,
      displayName: null,
      avatarUrl: null,
      isBot: false,
      lastSeenAt: daysAgo(31),
    });

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(0);
    expect(members.get('guild-1', 'quiet')).toBeDefined();
  });

  it('should retain active members with profile', () => {
    settings.setRetention('guild-1', 30);
    members.upsert({
      guildId: 'guild-1',
      userId: 'active',
      joinedAt: daysAgo(60),
      leftAt: null,
      username: 'alice',
      globalName: 'Alice',
      displayName: 'Alice',
      avatarUrl: 'https://cdn.example/alice.png',
      isBot: false,
      lastSeenAt: daysAgo(31),
    });

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(0);
    expect(members.get('guild-1', 'active')).toBeDefined();
  });

  it('should sum event and member deletions', () => {
    settings.setRetention('guild-1', 10);
    addEvent('guild-1', daysAgo(11));
    addMember('guild-1', 'left-user', daysAgo(11));

    expect(purgeExpired(settings, events, members, undefined, now)).toBe(2);
    expect(events.count('guild-1', 'user-1')).toBe(0);
    expect(members.get('guild-1', 'left-user')).toBeUndefined();
  });

  it('should log a guild failure and continue', () => {
    const failing: SettingsRepo = {
      ...settings,
      listGuildIds: () => ['guild-broken', 'guild-1'],
      get: (id) => {
        if (id === 'guild-broken') {
          throw new Error('boom');
        }
        return settings.get(id);
      },
    };
    const logger = { error: vi.fn() } as unknown as Logger;
    settings.setRetention('guild-1', 1);
    addEvent('guild-1', daysAgo(2));

    expect(purgeExpired(failing, events, members, logger, now)).toBe(1);
    expect(logger.error).toHaveBeenCalledWith(
      { err: expect.any(Error), guildId: 'guild-broken' },
      'Failed to purge expired guild data',
    );
    expect(events.count('guild-1', 'user-1')).toBe(0);
  });

  it('should default to the current time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    settings.setRetention('guild-1', 30);
    addEvent('guild-1', daysAgo(31));

    expect(purgeExpired(settings, events, members)).toBe(1);
    expect(events.count('guild-1', 'user-1')).toBe(0);
  });
});

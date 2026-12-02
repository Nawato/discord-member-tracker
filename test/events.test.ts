import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createEventRepo, type EventInput, type EventRepo } from '../src/db/repositories/events.js';
import { createMembersRepo, type MemberRepo } from '../src/db/repositories/members.js';
import { openTestDb } from './helpers/db.js';

const base: EventInput = {
  guildId: 'guild-1',
  userId: 'user-1',
  type: 'join',
  occurredAt: '2026-01-01T00:00:00.000Z',
  actorId: null,
  details: {},
};

describe('events', () => {
  let db: DatabaseSync;
  let repo: EventRepo;
  let members: MemberRepo;

  beforeEach(() => {
    db = openTestDb();
    repo = createEventRepo(db);
    members = createMembersRepo(db);
  });

  afterEach(() => {
    db.close();
  });

  function addMember(guildId: string, userId: string): void {
    members.upsert({
      guildId,
      userId,
      joinedAt: null,
      leftAt: null,
      username: null,
      globalName: null,
      displayName: null,
      avatarUrl: null,
      isBot: false,
      lastSeenAt: base.occurredAt,
    });
  }

  function addEvent(overrides: Partial<EventInput> = {}): void {
    const event = { ...base, ...overrides };
    addMember(event.guildId, event.userId);
    repo.add(event);
  }

  function listTypes(guildId = base.guildId, userId = base.userId): string[] {
    return repo.list(guildId, userId, 20, 0).map((event) => event.type);
  }

  it('should add and list event', () => {
    addEvent({
      actorId: 'actor-1',
      details: { reason: 'spam', nested: { count: 2 } },
    });

    expect(repo.list(base.guildId, base.userId, 10, 0)).toEqual([
      {
        id: 1,
        guildId: base.guildId,
        userId: base.userId,
        type: 'join',
        occurredAt: base.occurredAt,
        actorId: 'actor-1',
        details: { reason: 'spam', nested: { count: 2 } },
      },
    ]);
  });

  it('should count member events', () => {
    addEvent();
    addEvent({ type: 'leave' });
    addEvent({ guildId: 'guild-2' });

    expect(repo.count(base.guildId, base.userId)).toBe(2);
    expect(repo.count('guild-2', base.userId)).toBe(1);
    expect(repo.count(base.guildId, 'missing')).toBe(0);
  });

  it('should list newest first', () => {
    addEvent({ type: 'oldest', occurredAt: '2026-01-01T00:00:00.000Z' });
    addEvent({ type: 'newest', occurredAt: '2026-03-01T00:00:00.000Z' });
    addEvent({ type: 'middle', occurredAt: '2026-02-01T00:00:00.000Z' });

    expect(listTypes()).toEqual(['newest', 'middle', 'oldest']);
  });

  it('should order equal timestamps by id descending', () => {
    addEvent({ type: 'first' });
    addEvent({ type: 'second' });

    expect(listTypes()).toEqual(['second', 'first']);
  });

  it('should paginate events', () => {
    addEvent({ type: 'oldest', occurredAt: '2026-01-01T00:00:00.000Z' });
    addEvent({ type: 'middle', occurredAt: '2026-02-01T00:00:00.000Z' });
    addEvent({ type: 'newest', occurredAt: '2026-03-01T00:00:00.000Z' });

    expect(repo.list(base.guildId, base.userId, 2, 0).map((event) => event.type)).toEqual([
      'newest',
      'middle',
    ]);
    expect(repo.list(base.guildId, base.userId, 2, 2).map((event) => event.type)).toEqual([
      'oldest',
    ]);
    expect(repo.list(base.guildId, base.userId, 2, 3)).toEqual([]);
  });

  it('should clamp negative and invalid paging values', () => {
    addEvent();

    expect(repo.list(base.guildId, base.userId, 10, -5)).toHaveLength(1);
    expect(repo.list(base.guildId, base.userId, -1, 0)).toEqual([]);
    expect(repo.list(base.guildId, base.userId, Number.NaN, 0)).toEqual([]);
  });

  it('should fall back to empty details', () => {
    addEvent({ type: 'broken' });
    addEvent({ type: 'array' });
    const update = db.prepare('UPDATE member_events SET details_json = ? WHERE type = ?');
    update.run('not json', 'broken');
    update.run('[]', 'array');

    const events = repo.list(base.guildId, base.userId, 10, 0);
    expect(events.find((event) => event.type === 'broken')?.details).toEqual({});
    expect(events.find((event) => event.type === 'array')?.details).toEqual({});
  });

  it('should isolate guilds and users', () => {
    addEvent();
    addEvent({ userId: 'user-2', type: 'leave' });
    addEvent({ guildId: 'guild-2', type: 'ban' });

    expect(listTypes()).toEqual(['join']);
    expect(listTypes(base.guildId, 'user-2')).toEqual(['leave']);
    expect(listTypes('guild-2', base.userId)).toEqual(['ban']);
    expect(repo.count(base.guildId, base.userId)).toBe(1);
    expect(repo.count(base.guildId, 'user-2')).toBe(1);
    expect(repo.count('guild-2', base.userId)).toBe(1);
  });

  it('should treat injected strings as data', () => {
    const guildId = "guild-' OR '1'='1";
    const userId = "user-' OR '1'='1";
    addEvent({ guildId, userId, type: "join'); DROP TABLE member_events; --" });
    addEvent();

    expect(listTypes(guildId, userId)).toEqual(["join'); DROP TABLE member_events; --"]);
    expect(repo.count(guildId, userId)).toBe(1);
    expect(repo.count(base.guildId, base.userId)).toBe(1);

    repo.purgeUser(guildId, userId);

    expect(repo.count(guildId, userId)).toBe(0);
    expect(repo.count(base.guildId, base.userId)).toBe(1);
  });

  it('should purge events before cutoff', () => {
    const cutoff = '2026-02-01T00:00:00.000Z';
    addEvent({ type: 'old', occurredAt: '2026-01-31T23:59:59.999Z' });
    addEvent({ type: 'boundary', occurredAt: cutoff });
    addEvent({ type: 'new', occurredAt: '2026-02-01T00:00:00.001Z' });
    addEvent({ guildId: 'guild-2', type: 'other', occurredAt: '2026-01-01T00:00:00.000Z' });

    expect(repo.purgeBefore(base.guildId, cutoff)).toBe(1);
    expect(listTypes()).toEqual(['new', 'boundary']);
    expect(repo.count('guild-2', base.userId)).toBe(1);

    expect(repo.purgeBefore('guild-2', cutoff)).toBe(1);
    expect(repo.count('guild-2', base.userId)).toBe(0);
  });

  it('should purge all member events', () => {
    addEvent({ type: 'join' });
    addEvent({ type: 'leave' });
    addEvent({ userId: 'user-2', type: 'join' });
    addEvent({ guildId: 'guild-2', type: 'join' });

    repo.purgeUser(base.guildId, base.userId);

    expect(repo.count(base.guildId, base.userId)).toBe(0);
    expect(repo.count(base.guildId, 'user-2')).toBe(1);
    expect(repo.count('guild-2', base.userId)).toBe(1);
  });

  it('should scrub actor references and keep events', () => {
    addEvent({ type: 'ban', actorId: 'mod-1' });
    addEvent({ userId: 'user-2', type: 'ban', actorId: 'mod-1' });
    addEvent({ userId: 'user-2', type: 'kick', actorId: 'mod-2' });
    addEvent({ guildId: 'guild-2', userId: 'user-2', type: 'ban', actorId: 'mod-1' });

    expect(repo.scrubActor(base.guildId, 'mod-1')).toBe(2);
    expect(repo.count(base.guildId, base.userId)).toBe(1);
    expect(repo.count(base.guildId, 'user-2')).toBe(2);
    expect(repo.count('guild-2', 'user-2')).toBe(1);

    expect(repo.list(base.guildId, base.userId, 10, 0)[0]?.actorId).toBeNull();
    const other = repo.list(base.guildId, 'user-2', 10, 0);
    expect(other.find((event) => event.type === 'ban')?.actorId).toBeNull();
    expect(other.find((event) => event.type === 'kick')?.actorId).toBe('mod-2');
    expect(repo.list('guild-2', 'user-2', 10, 0)[0]?.actorId).toBe('mod-1');
  });
});

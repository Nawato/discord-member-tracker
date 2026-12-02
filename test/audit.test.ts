import {
  AuditLogEvent,
  Collection,
  type Guild,
  type GuildAuditLogsEntry,
  PermissionFlagsBits,
} from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { type AuditKind, findAudit, findLeaveAction } from '../src/lib/audit.js';

const now = Date.parse('2026-01-01T00:00:00.000Z');
const targetId = 'user-1';
const executorId = 'mod-1';
const executorName = 'moderator';
const reason = 'spam';

type Change = {
  key: string;
  old?: unknown;
  new?: unknown;
};

type EntryOptions = {
  targetId?: string;
  executorId?: string;
  executorName?: string;
  reason?: string;
  at?: number;
  action?: AuditLogEvent;
  changes?: Change[];
};

type GuildOptions = {
  canView?: boolean;
  entries?: GuildAuditLogsEntry[];
  fail?: boolean;
  gate?: Promise<void>;
};

let entrySeq = 0;
let guildSeq = 0;

function fakeEntry(options: EntryOptions = {}): GuildAuditLogsEntry {
  const at = options.at ?? now - 1_000;

  return {
    id: `entry-${++entrySeq}`,
    action: options.action ?? AuditLogEvent.MemberKick,
    targetId: options.targetId ?? targetId,
    executorId: options.executorId ?? executorId,
    executor: { username: options.executorName ?? executorName },
    reason: options.reason ?? reason,
    createdAt: new Date(at),
    createdTimestamp: at,
    changes: options.changes ?? [],
  } as unknown as GuildAuditLogsEntry;
}

function fakeGuild(options: GuildOptions = {}) {
  const fetch = vi.fn(async (_query?: { type?: AuditLogEvent; limit?: number }) => {
    if (options.gate) {
      await options.gate;
    }
    if (options.fail) {
      throw new Error('missing access');
    }

    const entries = new Collection<string, GuildAuditLogsEntry>();
    for (const entry of options.entries ?? []) {
      entries.set(entry.id, entry);
    }
    return { entries };
  });
  const has = vi.fn(() => options.canView ?? true);

  const guild = {
    id: `guild-${++guildSeq}`,
    members: { me: { permissions: { has } } },
    fetchAuditLogs: fetch,
  } as unknown as Guild;

  return { guild, fetch, has };
}

function timeoutChange(state: 'applied' | 'removed', value?: unknown): Change[] {
  return [
    {
      key: 'communication_disabled_until',
      new: state === 'applied' ? (value ?? new Date(now + 60_000).toISOString()) : value,
    },
  ];
}

describe('audit', () => {
  it('should find matching entry', async () => {
    const { guild } = fakeGuild({ entries: [fakeEntry()] });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toEqual({
      executorId,
      executorName,
      reason,
      createdAt: new Date(now - 1_000),
    });
  });

  it('should ignore wrong target', async () => {
    const { guild } = fakeGuild({ entries: [fakeEntry({ targetId: 'user-2' })] });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toBeNull();
  });

  it('should ignore stale entry', async () => {
    const { guild } = fakeGuild({ entries: [fakeEntry({ at: now - 15_001 })] });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toBeNull();
  });

  it('should return newest match', async () => {
    const entries = [
      fakeEntry({ at: now - 2_000, reason: 'old' }),
      fakeEntry({ at: now - 1_000, reason: 'new' }),
    ];
    const { guild } = fakeGuild({ entries });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toMatchObject({
      reason: 'new',
    });
  });

  it('should skip timeout entry without timeout change', async () => {
    const { guild } = fakeGuild({
      entries: [fakeEntry({ changes: [{ key: 'nick' }] })],
    });

    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'applied' }),
    ).resolves.toBeNull();
  });

  it('should match applied timeout', async () => {
    const { guild } = fakeGuild({
      entries: [fakeEntry({ changes: timeoutChange('applied') })],
    });

    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'applied' }),
    ).resolves.toMatchObject({
      executorId,
      executorName,
    });
  });

  it('should match removed timeout', async () => {
    const { guild } = fakeGuild({
      entries: [fakeEntry({ changes: timeoutChange('removed', null) })],
    });

    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'removed' }),
    ).resolves.toMatchObject({
      executorId,
      executorName,
    });
  });

  it('should treat missing timeout value as removed', async () => {
    const { guild } = fakeGuild({
      entries: [fakeEntry({ changes: timeoutChange('removed', undefined) })],
    });

    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'removed' }),
    ).resolves.toMatchObject({
      executorId,
      executorName,
    });
  });

  it('should filter timeout direction', async () => {
    const entries = [
      fakeEntry({ at: now - 2_000, reason: 'applied', changes: timeoutChange('applied') }),
      fakeEntry({ at: now - 1_000, reason: 'removed', changes: timeoutChange('removed', null) }),
    ];
    const { guild } = fakeGuild({ entries });

    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'applied' }),
    ).resolves.toMatchObject({ reason: 'applied' });
    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'removed' }),
    ).resolves.toMatchObject({ reason: 'removed' });
  });

  it('should not apply cached timeout entry to removed lookup', async () => {
    const { guild, fetch } = fakeGuild({
      entries: [fakeEntry({ changes: timeoutChange('applied') })],
    });

    await expect(
      findAudit(guild, 'timeout', targetId, now, { timeoutState: 'applied' }),
    ).resolves.toMatchObject({ executorId });
    await expect(
      findAudit(guild, 'timeout', targetId, now + 1, { timeoutState: 'removed' }),
    ).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('should skip fetch without view audit log', async () => {
    const { guild, fetch, has } = fakeGuild({ canView: false });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toBeNull();
    expect(has).toHaveBeenCalledWith(PermissionFlagsBits.ViewAuditLog);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('should cache lookups and refresh after TTL', async () => {
    const { guild, fetch } = fakeGuild({ entries: [fakeEntry()] });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toMatchObject({
      executorId,
    });
    await expect(findAudit(guild, 'kick', 'user-2', now + 2_999)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);

    await expect(findAudit(guild, 'kick', targetId, now + 3_000)).resolves.toMatchObject({
      executorId,
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('should share concurrent fetch', async () => {
    const { guild, fetch } = fakeGuild({ entries: [fakeEntry()] });

    const results = await Promise.all([
      findAudit(guild, 'kick', targetId, now),
      findAudit(guild, 'kick', targetId, now),
    ]);

    expect(results).toEqual([
      expect.objectContaining({ executorId }),
      expect.objectContaining({ executorId }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('should join in-flight fetch when fresh', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { guild, fetch } = fakeGuild({ entries: [fakeEntry()], gate });

    const first = findAudit(guild, 'kick', targetId, now);
    const second = findAudit(guild, 'kick', targetId, now, { fresh: true });
    release();

    await expect(Promise.all([first, second])).resolves.toEqual([
      expect.objectContaining({ executorId }),
      expect.objectContaining({ executorId }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('should bypass cache when fresh', async () => {
    const entries = [fakeEntry({ reason: 'old' })];
    const { guild, fetch } = fakeGuild({ entries });

    await expect(findAudit(guild, 'kick', targetId, now)).resolves.toMatchObject({
      reason: 'old',
    });

    entries.push(fakeEntry({ at: now - 500, reason: 'new' }));
    await expect(findAudit(guild, 'kick', targetId, now + 1)).resolves.toMatchObject({
      reason: 'old',
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    await expect(
      findAudit(guild, 'kick', targetId, now + 1, { fresh: true }),
    ).resolves.toMatchObject({
      reason: 'new',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('should retry after fetch failure', async () => {
    const { guild, fetch } = fakeGuild({ fail: true });

    await expect(findAudit(guild, 'ban', targetId, now)).resolves.toBeNull();
    await expect(findAudit(guild, 'ban', targetId, now + 1)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('should isolate cache by guild and kind', async () => {
    const first = fakeGuild({ entries: [] });
    const second = fakeGuild({ entries: [] });

    await findAudit(first.guild, 'kick', targetId, now);
    await findAudit(first.guild, 'ban', targetId, now);
    await findAudit(second.guild, 'kick', targetId, now);

    expect(first.fetch).toHaveBeenCalledTimes(2);
    expect(second.fetch).toHaveBeenCalledTimes(1);
  });

  it('should evict oldest cached page', async () => {
    const first = fakeGuild({ entries: [] });
    await findAudit(first.guild, 'kick', targetId, now);

    for (let index = 0; index < 200; index += 1) {
      const { guild } = fakeGuild({ entries: [] });
      await findAudit(guild, 'kick', targetId, now);
    }

    await findAudit(first.guild, 'kick', targetId, now);
    expect(first.fetch).toHaveBeenCalledTimes(2);
  });

  it('should map kinds to audit events', async () => {
    const cases: [AuditKind, AuditLogEvent][] = [
      ['kick', AuditLogEvent.MemberKick],
      ['ban', AuditLogEvent.MemberBanAdd],
      ['unban', AuditLogEvent.MemberBanRemove],
      ['timeout', AuditLogEvent.MemberUpdate],
    ];

    for (const [kind, type] of cases) {
      const { guild, fetch } = fakeGuild({
        entries: [fakeEntry({ changes: timeoutChange('applied') })],
      });

      await findAudit(guild, kind, targetId, now);

      expect(fetch).toHaveBeenCalledWith({ type, limit: 50 });
    }
  });
});

describe('leave action', () => {
  it('should classify kick', async () => {
    const entry = fakeEntry({ action: AuditLogEvent.MemberKick, at: now - 1_000 });
    const { guild, fetch } = fakeGuild({ entries: [entry] });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toEqual({
      action: 'kick',
      match: {
        executorId,
        executorName,
        reason,
        createdAt: new Date(now - 1_000),
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith({ limit: 50 });
  });

  it('should classify ban', async () => {
    const entry = fakeEntry({ action: AuditLogEvent.MemberBanAdd, at: now - 1_000 });
    const { guild } = fakeGuild({ entries: [entry] });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toMatchObject({
      action: 'ban',
      match: { executorId },
    });
  });

  it('should return newest leave action', async () => {
    const banNewer = fakeGuild({
      entries: [
        fakeEntry({ action: AuditLogEvent.MemberKick, at: now - 2_000 }),
        fakeEntry({ action: AuditLogEvent.MemberBanAdd, at: now - 1_000 }),
      ],
    });
    const kickNewer = fakeGuild({
      entries: [
        fakeEntry({ action: AuditLogEvent.MemberBanAdd, at: now - 2_000 }),
        fakeEntry({ action: AuditLogEvent.MemberKick, at: now - 1_000 }),
      ],
    });

    await expect(
      findLeaveAction(banNewer.guild, targetId, now - 15_000, now),
    ).resolves.toMatchObject({ action: 'ban' });
    await expect(
      findLeaveAction(kickNewer.guild, targetId, now - 15_000, now),
    ).resolves.toMatchObject({ action: 'kick' });
  });

  it('should respect since lower bound', async () => {
    const since = now - 10_000;
    const before = fakeGuild({
      entries: [fakeEntry({ action: AuditLogEvent.MemberKick, at: now - 11_000 })],
    });
    const atBoundary = fakeGuild({
      entries: [fakeEntry({ action: AuditLogEvent.MemberKick, at: since })],
    });

    await expect(findLeaveAction(before.guild, targetId, since, now)).resolves.toBeNull();
    await expect(findLeaveAction(atBoundary.guild, targetId, since, now)).resolves.toMatchObject({
      action: 'kick',
    });
  });

  it('should ignore stale leave action', async () => {
    const { guild } = fakeGuild({
      entries: [fakeEntry({ action: AuditLogEvent.MemberKick, at: now - 15_001 })],
    });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toBeNull();
  });

  it('should ignore other actions and targets', async () => {
    const { guild } = fakeGuild({
      entries: [
        fakeEntry({ action: AuditLogEvent.MemberUpdate, at: now - 1_000 }),
        fakeEntry({ action: AuditLogEvent.MemberKick, targetId: 'user-2', at: now - 1_000 }),
      ],
    });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toBeNull();
  });

  it('should skip fetch without view audit log', async () => {
    const { guild, fetch } = fakeGuild({ canView: false });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('should share concurrent leave fetch', async () => {
    const { guild, fetch } = fakeGuild({
      entries: [fakeEntry({ action: AuditLogEvent.MemberKick, at: now - 1_000 })],
    });

    const results = await Promise.all([
      findLeaveAction(guild, targetId, now - 15_000, now),
      findLeaveAction(guild, targetId, now - 15_000, now),
    ]);

    expect(results).toEqual([
      expect.objectContaining({ action: 'kick' }),
      expect.objectContaining({ action: 'kick' }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('should see just-created leave action', async () => {
    const entries: GuildAuditLogsEntry[] = [];
    const { guild, fetch } = fakeGuild({ entries });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);

    entries.push(fakeEntry({ action: AuditLogEvent.MemberBanAdd, at: now - 100 }));
    await expect(findLeaveAction(guild, targetId, now - 15_000, now + 100)).resolves.toMatchObject({
      action: 'ban',
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('should return null on fetch failure', async () => {
    const { guild, fetch } = fakeGuild({ fail: true });

    await expect(findLeaveAction(guild, targetId, now - 15_000, now)).resolves.toBeNull();
    await expect(findLeaveAction(guild, targetId, now - 15_000, now + 1)).resolves.toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

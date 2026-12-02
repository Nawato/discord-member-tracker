import {
  AuditLogEvent,
  type Guild,
  type GuildAuditLogsEntry,
  PermissionFlagsBits,
} from 'discord.js';

export type AuditKind = 'kick' | 'ban' | 'unban' | 'timeout';

export type AuditOptions = {
  fresh?: boolean;
  timeoutState?: 'applied' | 'removed';
};

export type AuditMatch = {
  executorId: string | null;
  executorName: string | null;
  reason: string | null;
  createdAt: Date;
};

export type LeaveMatch = {
  action: 'kick' | 'ban';
  match: AuditMatch;
};

const events = {
  kick: AuditLogEvent.MemberKick,
  ban: AuditLogEvent.MemberBanAdd,
  unban: AuditLogEvent.MemberBanRemove,
  timeout: AuditLogEvent.MemberUpdate,
} as const satisfies Record<AuditKind, AuditLogEvent>;

const cacheTtlMs = 3_000;
const matchWindowMs = 15_000;
const maxCacheEntries = 200;

type PageKind = AuditKind | 'leave';
type TimeoutState = NonNullable<AuditOptions['timeoutState']>;

type Entry = {
  action: AuditLogEvent;
  targetId: string | null;
  executorId: string | null;
  executorName: string | null;
  reason: string | null;
  createdAt: Date;
  timestamp: number;
  timeoutState: TimeoutState | null;
};

type Page = {
  entries: Entry[];
  fetchedAt: number;
};

const pages = new Map<string, Page>();
const inFlight = new Map<string, Promise<Page | null>>();

function pageKey(guildId: string, kind: PageKind): string {
  return `${guildId}:${kind}`;
}

function canViewAuditLog(guild: Guild): boolean {
  return guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog) ?? false;
}

function timeoutState(entry: GuildAuditLogsEntry): TimeoutState | null {
  const change = entry.changes.find((item) => item.key === 'communication_disabled_until');
  if (!change) {
    return null;
  }

  return change.new === null || change.new === undefined ? 'removed' : 'applied';
}

function toEntry(entry: GuildAuditLogsEntry): Entry {
  return {
    action: entry.action,
    targetId: entry.targetId,
    executorId: entry.executorId,
    executorName: entry.executor?.username ?? null,
    reason: entry.reason ?? null,
    createdAt: entry.createdAt,
    timestamp: entry.createdTimestamp,
    timeoutState: timeoutState(entry),
  };
}

async function fetchEntries(guild: Guild, kind: PageKind): Promise<Entry[]> {
  const logs =
    kind === 'leave'
      ? await guild.fetchAuditLogs({ limit: 50 })
      : await guild.fetchAuditLogs({ type: events[kind], limit: 50 });

  return [...logs.entries.values()].map(toEntry);
}

function cachePage(key: string, page: Page): void {
  pages.delete(key);
  pages.set(key, page);

  while (pages.size > maxCacheEntries) {
    const oldest = pages.keys().next();
    if (oldest.done) {
      return;
    }
    pages.delete(oldest.value);
  }
}

async function loadPage(
  guild: Guild,
  kind: PageKind,
  now: number,
  options: { fresh?: boolean; cache?: boolean } = {},
): Promise<Page | null> {
  const { fresh = false, cache = true } = options;
  const key = pageKey(guild.id, kind);

  if (cache && !fresh) {
    const page = pages.get(key);
    if (page && now - page.fetchedAt < cacheTtlMs) {
      return page;
    }
  }

  const pending = inFlight.get(key);
  if (pending) {
    return pending;
  }

  const request = fetchEntries(guild, kind)
    .then((entries) => {
      const page = { entries, fetchedAt: now };
      if (cache) {
        cachePage(key, page);
      }
      return page;
    })
    .catch(() => null)
    .finally(() => {
      inFlight.delete(key);
    });

  inFlight.set(key, request);
  return request;
}

function toMatch(entry: Entry): AuditMatch {
  return {
    executorId: entry.executorId,
    executorName: entry.executorName,
    reason: entry.reason,
    createdAt: entry.createdAt,
  };
}

function newest(
  entries: Entry[],
  targetId: string,
  oldest: number,
  accept: (entry: Entry) => boolean,
): Entry | null {
  let match: Entry | null = null;

  for (const entry of entries) {
    if (entry.targetId !== targetId || entry.timestamp < oldest || !accept(entry)) {
      continue;
    }
    if (!match || entry.timestamp > match.timestamp) {
      match = entry;
    }
  }

  return match;
}

export async function findAudit(
  guild: Guild,
  kind: AuditKind,
  targetId: string,
  now = Date.now(),
  options: AuditOptions = {},
): Promise<AuditMatch | null> {
  if (!canViewAuditLog(guild)) {
    return null;
  }

  const page = await loadPage(guild, kind, now, { fresh: options.fresh });
  if (!page) {
    return null;
  }

  const match = newest(page.entries, targetId, now - matchWindowMs, (entry) => {
    if (kind !== 'timeout') {
      return true;
    }
    if (!entry.timeoutState) {
      return false;
    }
    return !options.timeoutState || entry.timeoutState === options.timeoutState;
  });

  return match ? toMatch(match) : null;
}

export async function findLeaveAction(
  guild: Guild,
  targetId: string,
  since: number,
  now = Date.now(),
): Promise<LeaveMatch | null> {
  if (!canViewAuditLog(guild)) {
    return null;
  }

  const page = await loadPage(guild, 'leave', now, { fresh: true, cache: false });
  if (!page) {
    return null;
  }

  const oldest = Math.max(now - matchWindowMs, since);
  const match = newest(page.entries, targetId, oldest, (entry) => {
    return entry.action === AuditLogEvent.MemberKick || entry.action === AuditLogEvent.MemberBanAdd;
  });

  if (!match) {
    return null;
  }

  return {
    action: match.action === AuditLogEvent.MemberKick ? 'kick' : 'ban',
    match: toMatch(match),
  };
}

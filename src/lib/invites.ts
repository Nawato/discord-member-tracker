import { type Guild, type Invite, PermissionFlagsBits } from 'discord.js';
import type { Logger } from './logger.js';

export type InviteInfo = {
  code: string;
  inviterId: string | null;
  inviterName: string | null;
};

export type InviteTracker = {
  sync(guild: Guild): Promise<void>;
  create(invite: Invite): void;
  remove(invite: Invite): void;
  resolve(guild: Guild): Promise<InviteInfo | null>;
};

type InviteRecord = {
  uses: number;
  inviterId: string | null;
  inviterName: string | null;
};

type InviteCache = Map<string, InviteRecord>;

// An invite first seen with one use is a single-use code and likely the join source.
const SINGLE_USE = 1;

function canManage(guild: Guild): boolean {
  return guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild) ?? false;
}

function record(invite: Invite): InviteRecord {
  return {
    uses: invite.uses ?? 0,
    inviterId: invite.inviterId ?? invite.inviter?.id ?? null,
    inviterName: invite.inviter?.username ?? null,
  };
}

function snapshot(invites: Iterable<Invite>): InviteCache {
  const cache: InviteCache = new Map();

  for (const invite of invites) {
    cache.set(invite.code, record(invite));
  }

  return cache;
}

function info(code: string, entry: InviteRecord): InviteInfo {
  return {
    code,
    inviterId: entry.inviterId,
    inviterName: entry.inviterName,
  };
}

function findInvite(
  next: InviteCache,
  cached: InviteCache,
  vanity: string | null,
): InviteInfo | null {
  let match: InviteInfo | null = null;
  let increase = 0;

  for (const [code, entry] of next) {
    if (code === vanity) {
      continue;
    }

    const before = cached.get(code);
    if (!before && entry.uses !== SINGLE_USE) {
      continue;
    }

    const delta = before ? entry.uses - before.uses : entry.uses;
    if (delta > increase) {
      match = info(code, entry);
      increase = delta;
    }
  }

  return match;
}

async function fetchInvites(guild: Guild, logger?: Logger): Promise<InviteCache | null> {
  try {
    const invites = await guild.invites.fetch();
    return snapshot(invites.values());
  } catch (err) {
    logger?.warn({ err, guildId: guild.id }, 'Failed to fetch guild invites');
    return null;
  }
}

function enqueue<T>(
  queues: Map<string, Promise<void>>,
  guildId: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = queues.get(guildId) ?? Promise.resolve();
  const result = previous.then(task);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );

  queues.set(guildId, tail);
  void tail.then(() => {
    if (queues.get(guildId) === tail) {
      queues.delete(guildId);
    }
  });

  return result;
}

export function createInviteTracker(logger?: Logger): InviteTracker {
  const caches = new Map<string, InviteCache>();
  const queues = new Map<string, Promise<void>>();

  return {
    async sync(guild: Guild): Promise<void> {
      if (!canManage(guild)) {
        return;
      }

      await enqueue(queues, guild.id, async () => {
        const next = await fetchInvites(guild, logger);
        if (!next) {
          caches.delete(guild.id);
          return;
        }

        caches.set(guild.id, next);
      });
    },

    create(invite: Invite): void {
      const cache = invite.guild ? caches.get(invite.guild.id) : undefined;
      if (cache) {
        cache.set(invite.code, record(invite));
      }
    },

    remove(invite: Invite): void {
      const cache = invite.guild ? caches.get(invite.guild.id) : undefined;
      cache?.delete(invite.code);
    },

    async resolve(guild: Guild): Promise<InviteInfo | null> {
      if (!canManage(guild)) {
        return null;
      }

      return enqueue(queues, guild.id, async () => {
        const next = await fetchInvites(guild, logger);
        if (!next) {
          caches.delete(guild.id);
          return null;
        }

        const cached = caches.get(guild.id);
        if (!cached) {
          caches.set(guild.id, next);
          return null;
        }

        const match = findInvite(next, cached, guild.vanityURLCode);
        caches.set(guild.id, next);
        return match;
      });
    },
  };
}

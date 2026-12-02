import { Collection, type Guild, type Invite, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { createInviteTracker } from '../src/lib/invites.js';
import type { Logger } from '../src/lib/logger.js';

const guildId = 'guild-1';

type GuildState = {
  invites: Invite[];
  fail: boolean;
  fetches: number;
  active: number;
  maxActive: number;
  gate: Promise<void>;
};

function buildGate(): { gate: Promise<void>; release: () => void } {
  let release = () => {};

  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { gate, release };
}

function buildInvite(
  code: string,
  uses = 0,
  inviter: { id: string; name: string } | null = {
    id: `user-${code}`,
    name: `name-${code}`,
  },
  inviteGuildId = guildId,
): Invite {
  return {
    code,
    uses,
    inviterId: inviter?.id ?? null,
    inviter: inviter ? { username: inviter.name } : null,
    guild: { id: inviteGuildId },
  } as unknown as Invite;
}

function buildGuild(
  id = guildId,
  options: { manage?: boolean; vanity?: string | null } = {},
): { guild: Guild; state: GuildState } {
  const state: GuildState = {
    invites: [],
    fail: false,
    fetches: 0,
    active: 0,
    maxActive: 0,
    gate: Promise.resolve(),
  };
  const guild = {
    id,
    name: `Guild ${id}`,
    vanityURLCode: options.vanity ?? null,
    members: {
      me: {
        permissions: {
          has: (flag: bigint) =>
            flag === PermissionFlagsBits.ManageGuild && (options.manage ?? true),
        },
      },
    },
    invites: {
      fetch: async () => {
        state.fetches += 1;
        state.active += 1;
        state.maxActive = Math.max(state.maxActive, state.active);
        try {
          await state.gate;
          if (state.fail) {
            throw new Error('Missing Access');
          }
          return new Collection<string, Invite>(
            state.invites.map((invite) => [invite.code, invite] as const),
          );
        } finally {
          state.active -= 1;
        }
      },
    },
  } as unknown as Guild;

  return { guild, state };
}

describe('invite tracker', () => {
  it('should cache invites on sync', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 2)];

    await tracker.sync(guild);
    state.invites = [buildInvite('alpha', 3)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: 'user-alpha',
      inviterName: 'name-alpha',
    });
  });

  it('should seed baseline on first resolve', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 4)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();

    state.invites = [buildInvite('alpha', 5)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: 'user-alpha',
      inviterName: 'name-alpha',
    });
  });

  it('should add created invite to cache', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    await tracker.sync(guild);

    tracker.create(buildInvite('alpha', 1));
    state.invites = [buildInvite('alpha', 1)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();
  });

  it('should remove invite from cache', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 5), buildInvite('beta', 1)];
    await tracker.sync(guild);

    tracker.remove(buildInvite('alpha', 5));
    state.invites = [buildInvite('beta', 2)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'beta',
      inviterId: 'user-beta',
      inviterName: 'name-beta',
    });
  });

  it('should attribute recreated single-use invite', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 5), buildInvite('beta', 1)];
    await tracker.sync(guild);

    tracker.remove(buildInvite('alpha', 5));
    state.invites = [buildInvite('alpha', 1), buildInvite('beta', 1)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: 'user-alpha',
      inviterName: 'name-alpha',
    });
  });

  it('should attribute after invite deletion', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 5), buildInvite('beta', 1)];
    await tracker.sync(guild);

    state.invites = [buildInvite('beta', 2)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'beta',
      inviterId: 'user-beta',
      inviterName: 'name-beta',
    });
  });

  it('should resolve increased uses', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    const inviter = { id: 'user-1', name: 'Mod_*Name*' };
    state.invites = [buildInvite('alpha', 1, inviter), buildInvite('beta', 4)];
    await tracker.sync(guild);

    state.invites = [buildInvite('alpha', 2, inviter), buildInvite('beta', 4)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: 'user-1',
      inviterName: 'Mod_*Name*',
    });
    await expect(tracker.resolve(guild)).resolves.toBeNull();
  });

  it('should resolve new invite', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    await tracker.sync(guild);

    state.invites = [buildInvite('fresh', 1, { id: 'user-3', name: 'Creator' })];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'fresh',
      inviterId: 'user-3',
      inviterName: 'Creator',
    });
    await expect(tracker.resolve(guild)).resolves.toBeNull();
  });

  it('should treat new invite with multiple uses as ambiguous', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    await tracker.sync(guild);

    state.invites = [buildInvite('fresh', 2)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();
  });

  it('should ignore unchanged invites', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 2)];
    await tracker.sync(guild);

    await expect(tracker.resolve(guild)).resolves.toBeNull();
  });

  it('should resolve invite without inviter', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 1, null)];
    await tracker.sync(guild);

    state.invites = [buildInvite('alpha', 2, null)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: null,
      inviterName: null,
    });
  });

  it('should skip vanity invite', async () => {
    const { guild, state } = buildGuild(guildId, { vanity: 'vanity' });
    const tracker = createInviteTracker();
    await tracker.sync(guild);

    state.invites = [buildInvite('vanity', 1)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();
  });

  it('should skip without Manage Guild', async () => {
    const { guild, state } = buildGuild(guildId, { manage: false });
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 1)];

    await tracker.sync(guild);

    await expect(tracker.resolve(guild)).resolves.toBeNull();
    expect(state.fetches).toBe(0);
  });

  it('should clear cache on fetch failure', async () => {
    const { guild, state } = buildGuild();
    const warn = vi.fn();
    const tracker = createInviteTracker({ warn } as unknown as Logger);
    state.invites = [buildInvite('alpha', 2)];
    await tracker.sync(guild);

    state.fail = true;
    state.invites = [buildInvite('alpha', 3)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(
      { err: expect.any(Error), guildId: guild.id },
      'Failed to fetch guild invites',
    );

    state.fail = false;
    state.invites = [buildInvite('alpha', 4)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();

    state.invites = [buildInvite('alpha', 5)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: 'user-alpha',
      inviterName: 'name-alpha',
    });
  });

  it('should clear cache on sync failure', async () => {
    const { guild, state } = buildGuild();
    const warn = vi.fn();
    const tracker = createInviteTracker({ warn } as unknown as Logger);
    state.invites = [buildInvite('alpha', 2)];
    await tracker.sync(guild);

    state.fail = true;

    await expect(tracker.sync(guild)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      { err: expect.any(Error), guildId: guild.id },
      'Failed to fetch guild invites',
    );

    state.fail = false;
    state.invites = [buildInvite('alpha', 3)];

    await expect(tracker.resolve(guild)).resolves.toBeNull();

    state.invites = [buildInvite('alpha', 4)];

    await expect(tracker.resolve(guild)).resolves.toEqual({
      code: 'alpha',
      inviterId: 'user-alpha',
      inviterName: 'name-alpha',
    });
  });

  it('should serialize concurrent resolves', async () => {
    const { guild, state } = buildGuild();
    const tracker = createInviteTracker();
    state.invites = [buildInvite('alpha', 1)];
    await tracker.sync(guild);

    const { gate, release } = buildGate();
    state.gate = gate;
    state.invites = [buildInvite('alpha', 2)];

    const first = tracker.resolve(guild);
    const second = tracker.resolve(guild);

    await vi.waitFor(() => expect(state.active).toBe(1));
    expect(state.fetches).toBe(2);
    expect(state.maxActive).toBe(1);

    release();

    const results = await Promise.all([first, second]);

    expect(state.maxActive).toBe(1);
    expect(results).toEqual([
      { code: 'alpha', inviterId: 'user-alpha', inviterName: 'name-alpha' },
      null,
    ]);
  });

  it('should isolate guild caches', async () => {
    const one = buildGuild('guild-1');
    const two = buildGuild('guild-2');
    const tracker = createInviteTracker();
    one.state.invites = [buildInvite('shared', 1, { id: 'user-1', name: 'One' }, 'guild-1')];
    two.state.invites = [buildInvite('shared', 1, { id: 'user-2', name: 'Two' }, 'guild-2')];
    await tracker.sync(one.guild);
    await tracker.sync(two.guild);

    one.state.invites = [buildInvite('shared', 2, { id: 'user-1', name: 'One' }, 'guild-1')];

    await expect(tracker.resolve(one.guild)).resolves.toEqual({
      code: 'shared',
      inviterId: 'user-1',
      inviterName: 'One',
    });
    await expect(tracker.resolve(two.guild)).resolves.toBeNull();
  });
});

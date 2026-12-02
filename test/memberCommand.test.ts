import type { DatabaseSync } from 'node:sqlite';
import {
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
  MessageFlags,
} from 'discord.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CommandDeps, runCommand } from '../src/commands/index.js';
import { data as memberData } from '../src/commands/member.js';
import { createEventRepo, type EventRepo } from '../src/db/repositories/events.js';
import { createMembersRepo, type MemberRepo } from '../src/db/repositories/members.js';
import { createSettingsRepo, type SettingsRepo } from '../src/db/repositories/settings.js';
import type { Logger } from '../src/lib/logger.js';
import { openTestDb } from './helpers/db.js';

const guildId = 'guild-1';
const userId = 'user-1';
const now = new Date('2026-06-01T00:00:00.000Z');

type ReplyPayload = {
  content?: string;
  embeds?: {
    data: {
      title?: string;
      description?: string;
      fields?: { name: string; value: string }[];
      footer?: { text?: string };
    };
  }[];
  flags?: number;
};

function fakeMember(
  options: {
    username?: string;
    displayName?: string;
    bot?: boolean;
    timeout?: Date | null;
    roles?: string[];
    created?: Date;
    joined?: Date;
  } = {},
): GuildMember {
  const roles = new Map<string, { id: string; name: string }>();
  roles.set(guildId, { id: guildId, name: '@everyone' });
  for (const name of options.roles ?? ['Member']) {
    roles.set(name, { id: name, name });
  }

  const username = options.username ?? 'alice';
  return {
    id: userId,
    user: {
      id: userId,
      username,
      displayName: options.displayName ?? username,
      bot: options.bot ?? false,
      createdAt: options.created ?? new Date('2020-01-01T00:00:00.000Z'),
    },
    displayName: options.displayName ?? username,
    joinedAt: options.joined ?? new Date('2026-02-01T00:00:00.000Z'),
    communicationDisabledUntil: options.timeout ?? null,
    roles: { cache: roles },
    displayAvatarURL: () => 'https://cdn.example/avatar.png',
  } as unknown as GuildMember;
}

function fakeGuild(member: GuildMember | null): Guild {
  return {
    id: guildId,
    name: 'Test Guild',
    members: {
      cache: new Map(),
      fetch: vi.fn(async () => {
        if (!member) {
          throw new Error('Unknown Member');
        }
        return member;
      }),
    },
  } as unknown as Guild;
}

function fakeInteraction(input: { subcommand: string; guild: Guild; page?: number }): {
  interaction: ChatInputCommandInteraction;
  replies: ReplyPayload[];
  edits: ReplyPayload[];
  deferrals: ReplyPayload[];
} {
  const replies: ReplyPayload[] = [];
  const edits: ReplyPayload[] = [];
  const deferrals: ReplyPayload[] = [];
  const interaction = {
    commandName: 'member',
    guild: input.guild,
    guildId,
    memberPermissions: { has: () => true },
    options: {
      getSubcommand: () => input.subcommand,
      getUser: () => ({
        id: userId,
        username: 'alice',
        displayName: 'alice',
        bot: false,
        createdAt: new Date('2020-01-01T00:00:00.000Z'),
      }),
      getInteger: () => input.page ?? null,
    },
    reply: vi.fn(async (payload: ReplyPayload) => {
      replies.push(payload);
    }),
    deferReply: vi.fn(async (payload: ReplyPayload) => {
      deferrals.push(payload);
    }),
    editReply: vi.fn(async (payload: ReplyPayload | string) => {
      edits.push(typeof payload === 'string' ? { content: payload } : payload);
    }),
  } as unknown as ChatInputCommandInteraction;

  return { interaction, replies, edits, deferrals };
}

function fieldValue(payloads: ReplyPayload[], name: string): string | undefined {
  return payloads[0]?.embeds?.[0]?.data.fields?.find((field) => field.name === name)?.value;
}

function description(payloads: ReplyPayload[]): string | undefined {
  return payloads[0]?.embeds?.[0]?.data.description;
}

describe('member command', () => {
  let db: DatabaseSync;
  let settings: SettingsRepo;
  let members: MemberRepo;
  let events: EventRepo;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    db = openTestDb();
    settings = createSettingsRepo(db);
    members = createMembersRepo(db);
    events = createEventRepo(db);
  });

  afterEach(() => {
    vi.useRealTimers();
    db.close();
  });

  function deps(): CommandDeps {
    return {
      settings,
      members,
      events,
      logger: { error: vi.fn(), info: vi.fn() } as unknown as Logger,
      checkChannel: vi.fn(),
      send: vi.fn(),
    } as unknown as CommandDeps;
  }

  function storeMember(
    overrides: {
      leftAt?: string | null;
      username?: string;
      displayName?: string;
      lastSeenAt?: string;
    } = {},
  ): void {
    members.upsert({
      guildId,
      userId,
      joinedAt: '2026-01-01T00:00:00.000Z',
      leftAt: overrides.leftAt ?? null,
      username: overrides.username ?? 'alice',
      globalName: 'Alice',
      displayName: overrides.displayName ?? 'Alice',
      avatarUrl: 'https://cdn.example/stored.png',
      isBot: false,
      lastSeenAt: overrides.lastSeenAt ?? '2026-05-01T00:00:00.000Z',
    });
  }

  function addEvents(count: number): void {
    for (let index = 0; index < count; index += 1) {
      events.add({
        guildId,
        userId,
        type: `e${String(index).padStart(2, '0')}`,
        occurredAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
        actorId: null,
        details: {},
      });
    }
  }

  it('should describe actor anonymization', () => {
    const json = memberData.toJSON();
    const forget = json.options?.find((option) => option.name === 'forget');

    expect(forget?.description).toBe(
      "Erase stored data and anonymize moderator references in other members' history.",
    );
  });

  it('should defer info before fetching', async () => {
    storeMember();
    const guild = fakeGuild(null);
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      subcommand: 'info',
      guild,
    });

    await runCommand(interaction, deps());

    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(guild.members.fetch).toHaveBeenCalledWith(userId);
    expect(replies).toHaveLength(0);
    expect(edits[0]?.embeds?.[0]?.data.title).toBe('Member info');
  });

  it('should use stored data without a live member', async () => {
    storeMember();
    addEvents(2);
    const { interaction, edits } = fakeInteraction({
      subcommand: 'info',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(edits[0]?.flags).toBeUndefined();
    expect(edits[0]?.embeds?.[0]?.data.title).toBe('Member info');
    expect(description(edits)).toBe(`<@${userId}> (alice / Alice)`);
    expect(fieldValue(edits, 'Joined')).toBe(`<t:${Date.UTC(2026, 0, 1) / 1000}:F>`);
    expect(fieldValue(edits, 'Left')).toBe('Unknown');
    expect(fieldValue(edits, 'Last seen')).toBe(`<t:${Date.UTC(2026, 4, 1) / 1000}:F>`);
    expect(fieldValue(edits, 'Tenure')).toBe('151d');
    expect(fieldValue(edits, 'Account created')).toBe(
      `<t:${Date.UTC(2020, 0, 1) / 1000}:R> (<t:${Date.UTC(2020, 0, 1) / 1000}:F>)`,
    );
    expect(fieldValue(edits, 'Roles')).toBe('Unknown');
    expect(fieldValue(edits, 'Timeout')).toBe('Unknown');
    expect(fieldValue(edits, 'Bot')).toBe('No');
    expect(fieldValue(edits, 'Events')).toBe('2');
  });

  it('should use a fetched member', async () => {
    const member = fakeMember({
      bot: true,
      roles: ['Moderator'],
      timeout: new Date('2026-06-02T00:00:00.000Z'),
    });
    const { interaction, edits } = fakeInteraction({
      subcommand: 'info',
      guild: fakeGuild(member),
    });

    await runCommand(interaction, deps());

    expect(description(edits)).toBe(`<@${userId}> (alice)`);
    expect(fieldValue(edits, 'Joined')).toBe(`<t:${Date.UTC(2026, 1, 1) / 1000}:F>`);
    expect(fieldValue(edits, 'Left')).toBe('Not left');
    expect(fieldValue(edits, 'Last seen')).toBeUndefined();
    expect(fieldValue(edits, 'Account created')).toBe(
      `<t:${Date.UTC(2020, 0, 1) / 1000}:R> (<t:${Date.UTC(2020, 0, 1) / 1000}:F>)`,
    );
    expect(fieldValue(edits, 'Roles')).toBe('Moderator');
    expect(fieldValue(edits, 'Timeout')).toBe(`Until <t:${Date.UTC(2026, 5, 2) / 1000}:F>`);
    expect(fieldValue(edits, 'Bot')).toBe('Yes');
    expect(fieldValue(edits, 'Events')).toBe('0');
  });

  it('should prefer live data over stored', async () => {
    storeMember({
      leftAt: '2026-03-01T00:00:00.000Z',
      username: 'old-alice',
      displayName: 'Old Alice',
      lastSeenAt: '2026-03-02T00:00:00.000Z',
    });
    const member = fakeMember({ username: 'new-alice', displayName: 'New Alice' });
    const { interaction, edits } = fakeInteraction({
      subcommand: 'info',
      guild: fakeGuild(member),
    });

    await runCommand(interaction, deps());

    expect(description(edits)).toBe(`<@${userId}> (new-alice / New Alice)`);
    expect(fieldValue(edits, 'Joined')).toBe(`<t:${Date.UTC(2026, 1, 1) / 1000}:F>`);
    expect(fieldValue(edits, 'Left')).toBe('Not left');
    expect(fieldValue(edits, 'Last seen')).toBeUndefined();
  });

  it('should show a stored leave time', async () => {
    storeMember({ leftAt: '2026-03-01T00:00:00.000Z' });
    const { interaction, edits } = fakeInteraction({
      subcommand: 'info',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(fieldValue(edits, 'Left')).toBe(`<t:${Date.UTC(2026, 2, 1) / 1000}:F>`);
    expect(fieldValue(edits, 'Tenure')).toBe('59d');
  });

  it('should edit no data after deferring', async () => {
    const { interaction, replies, edits, deferrals } = fakeInteraction({
      subcommand: 'info',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(deferrals).toEqual([{ flags: MessageFlags.Ephemeral }]);
    expect(replies).toHaveLength(0);
    expect(edits).toEqual([{ content: 'No data.' }]);
  });

  it('should summarize event details', async () => {
    storeMember();
    events.add({
      guildId,
      userId,
      type: 'ban',
      occurredAt: '2026-05-04T00:00:00.000Z',
      actorId: 'mod-1',
      details: { reason: 'spam **now**' },
    });
    events.add({
      guildId,
      userId,
      type: 'profile',
      occurredAt: '2026-05-03T00:00:00.000Z',
      actorId: null,
      details: { labels: ['Username', 'Display name'], avatar: true },
    });
    events.add({
      guildId,
      userId,
      type: 'member',
      occurredAt: '2026-05-02T00:00:00.000Z',
      actorId: 'mod-2',
      details: { categories: ['nickname', 'timeout'], timeoutReason: 'cool down' },
    });
    events.add({
      guildId,
      userId,
      type: 'leave',
      occurredAt: '2026-05-01T00:00:00.000Z',
      actorId: null,
      details: { roles: 3 },
    });
    const { interaction, replies } = fakeInteraction({
      subcommand: 'history',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    const lines = description(replies)?.split('\n') ?? [];
    expect(lines[1]).toContain('by <@mod-1>');
    expect(lines[1]).toContain('Reason: spam');
    expect(lines[2]).toContain('Username, Display name');
    expect(lines[2]).toContain('avatar');
    expect(lines[3]).toContain('nickname, timeout');
    expect(lines[3]).toContain('Timeout reason: cool down');
    expect(lines[3]).toContain('by <@mod-2>');
    expect(lines[4]).toContain('3 roles');
  });

  it('should escape and truncate event details', async () => {
    storeMember();
    const reason = `@everyone **${'x'.repeat(300)}**`;
    events.add({
      guildId,
      userId,
      type: 'ban',
      occurredAt: '2026-05-01T00:00:00.000Z',
      actorId: null,
      details: { reason },
    });
    const { interaction, replies } = fakeInteraction({
      subcommand: 'history',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    const line = description(replies)?.split('\n')[1] ?? '';
    expect(line).toContain('\\*\\*');
    expect(line).not.toContain('x'.repeat(200));
    expect(line.length).toBeLessThan(400);
  });

  it('should paginate history newest first', async () => {
    storeMember();
    addEvents(12);
    const guild = fakeGuild(null);

    const first = fakeInteraction({ subcommand: 'history', guild, page: 1 });
    await runCommand(first.interaction, deps());

    const firstLines = description(first.replies)?.split('\n') ?? [];
    expect(firstLines[0]).toBe(`<@${userId}>`);
    expect(firstLines).toHaveLength(11);
    expect(firstLines[1]).toContain('e11');
    expect(firstLines[10]).toContain('e02');
    expect(first.replies[0]?.embeds?.[0]?.data.footer?.text).toBe('Page 1/2');

    const second = fakeInteraction({ subcommand: 'history', guild, page: 2 });
    await runCommand(second.interaction, deps());

    const secondLines = description(second.replies)?.split('\n') ?? [];
    expect(secondLines).toHaveLength(3);
    expect(secondLines[1]).toContain('e01');
    expect(secondLines[2]).toContain('e00');
    expect(second.replies[0]?.embeds?.[0]?.data.footer?.text).toBe('Page 2/2');
  });

  it('should clamp history pages', async () => {
    storeMember();
    addEvents(12);
    const { interaction, replies } = fakeInteraction({
      subcommand: 'history',
      guild: fakeGuild(null),
      page: 99,
    });

    await runCommand(interaction, deps());

    expect(replies[0]?.embeds?.[0]?.data.footer?.text).toBe('Page 2/2');
  });

  it('should reply no history', async () => {
    storeMember();
    const { interaction, replies } = fakeInteraction({
      subcommand: 'history',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(replies).toEqual([{ content: 'No history.', flags: MessageFlags.Ephemeral }]);
  });

  it('should erase member data', async () => {
    storeMember();
    addEvents(2);
    const { interaction, replies } = fakeInteraction({
      subcommand: 'forget',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(events.count(guildId, userId)).toBe(0);
    expect(members.get(guildId, userId)).toBeUndefined();
    expect(replies).toEqual([{ content: 'Member data erased.', flags: MessageFlags.Ephemeral }]);
  });

  it('should erase missing member data', async () => {
    const { interaction, replies } = fakeInteraction({
      subcommand: 'forget',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(replies).toEqual([{ content: 'Member data erased.', flags: MessageFlags.Ephemeral }]);
  });

  it('should anonymize actor references', async () => {
    storeMember();
    members.ensure(guildId, 'user-2');
    events.add({
      guildId,
      userId: 'user-2',
      type: 'ban',
      occurredAt: '2026-05-02T00:00:00.000Z',
      actorId: userId,
      details: { reason: 'spam' },
    });
    events.add({
      guildId,
      userId: 'user-2',
      type: 'join',
      occurredAt: '2026-05-01T00:00:00.000Z',
      actorId: null,
      details: {},
    });
    const { interaction, replies } = fakeInteraction({
      subcommand: 'forget',
      guild: fakeGuild(null),
    });

    await runCommand(interaction, deps());

    expect(events.count(guildId, 'user-2')).toBe(2);
    const rows = events.list(guildId, 'user-2', 10, 0);
    expect(rows.map((event) => event.type)).toEqual(['ban', 'join']);
    expect(rows.find((event) => event.type === 'ban')).toMatchObject({
      actorId: null,
      details: { reason: 'spam' },
    });
    expect(rows.find((event) => event.type === 'join')?.actorId).toBeNull();
    expect(replies).toEqual([{ content: 'Member data erased.', flags: MessageFlags.Ephemeral }]);
  });
});

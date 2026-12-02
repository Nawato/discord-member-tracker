import type { EmbedBuilder } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { buildJoin, type JoinView } from '../src/embeds/join.js';
import { buildLeave, type LeaveView } from '../src/embeds/leave.js';

const created = new Date('2023-05-06T07:08:09.000Z');
const joined = new Date('2024-02-03T04:05:06.000Z');
const left = new Date('2024-02-05T06:07:08.000Z');
const userId = '123456789012345678';
const username = 'bad_*name*';
const avatarUrl = 'https://cdn.discordapp.com/avatars/123/abc.png';

function joinView(overrides: Partial<JoinView> = {}): JoinView {
  return {
    userId,
    username,
    avatarUrl,
    accountCreatedAt: created,
    joinedAt: joined,
    memberCount: 1234,
    guildName: 'Test Guild',
    ...overrides,
  };
}

function leaveView(overrides: Partial<LeaveView> = {}): LeaveView {
  return {
    ...joinView(),
    leftAt: left,
    roles: ['Member', 'Moderator'],
    ...overrides,
  };
}

function field(embed: EmbedBuilder, name: string) {
  return embed.data.fields?.find((entry) => entry.name === name);
}

function fieldNames(embed: EmbedBuilder): string[] {
  return embed.data.fields?.map((entry) => entry.name) ?? [];
}

describe('join embed', () => {
  it('should use title and color', () => {
    const embed = buildJoin(joinView());

    expect(embed.data.title).toBe('Member joined');
    expect(embed.data.color).toBe(0x57f287);
  });

  it('should mention user and escape username', () => {
    const embed = buildJoin(joinView());

    expect(embed.data.description).toBe(`<@${userId}> (bad\\_\\*name\\*)`);
  });

  it('should include fields', () => {
    const embed = buildJoin(joinView());

    expect(fieldNames(embed)).toEqual(['Account created', 'Members', 'Joined']);
    expect(field(embed, 'Account created')?.value).toBe('<t:1683356889:R> (<t:1683356889:F>)');
    expect(field(embed, 'Members')?.value).toBe('1,234');
    expect(field(embed, 'Joined')?.value).toBe('<t:1706933106:F>');
  });

  it('should include invite', () => {
    const embed = buildJoin(
      joinView({
        invite: { code: 'abc123', inviterId: '987654321098765432', inviterName: 'Mod_*Name*' },
      }),
    );

    expect(field(embed, 'Invite')?.value).toBe(
      'abc123 by <@987654321098765432> (Mod\\_\\*Name\\*)',
    );
  });

  it('should render invite without name', () => {
    const embed = buildJoin(
      joinView({ invite: { code: 'abc123', inviterId: '987654321098765432', inviterName: null } }),
    );

    expect(field(embed, 'Invite')?.value).toBe('abc123 by <@987654321098765432>');
  });

  it('should render invite code without inviter', () => {
    const embed = buildJoin(
      joinView({ invite: { code: 'abc123', inviterId: null, inviterName: null } }),
    );

    expect(field(embed, 'Invite')?.value).toBe('abc123');
  });

  it('should show unknown invite', () => {
    const embed = buildJoin(joinView({ invite: null }));

    expect(field(embed, 'Invite')?.value).toBe('Unknown');
  });

  it('should omit invite when absent', () => {
    const embed = buildJoin(joinView());

    expect(field(embed, 'Invite')).toBeUndefined();
  });

  it('should include thumbnail, footer, and timestamp', () => {
    const embed = buildJoin(joinView());

    expect(embed.data.thumbnail?.url).toBe(avatarUrl);
    expect(embed.data.footer?.text).toBe('Test Guild');
    expect(embed.data.timestamp).toBe(joined.toISOString());
  });
});

describe('leave embed', () => {
  it('should use title and color', () => {
    const embed = buildLeave(leaveView());

    expect(embed.data.title).toBe('Member left');
    expect(embed.data.color).toBe(0x95a5a6);
  });

  it('should mention user and escape username', () => {
    const embed = buildLeave(leaveView());

    expect(embed.data.description).toBe(`<@${userId}> (bad\\_\\*name\\*)`);
  });

  it('should include fields', () => {
    const embed = buildLeave(leaveView());

    expect(fieldNames(embed)).toEqual([
      'Account created',
      'Members',
      'Joined',
      'Time in server',
      'Roles',
    ]);
    expect(field(embed, 'Account created')?.value).toBe('<t:1683356889:R> (<t:1683356889:F>)');
    expect(field(embed, 'Members')?.value).toBe('1,234');
    expect(field(embed, 'Joined')?.value).toBe('<t:1706933106:F>');
    expect(field(embed, 'Time in server')?.value).toBe('2d 2h');
    expect(field(embed, 'Roles')?.value).toBe('Member, Moderator');
  });

  it('should omit tenure when join date is unknown', () => {
    const embed = buildLeave(leaveView({ joinedAt: null }));

    expect(fieldNames(embed)).toEqual(['Account created', 'Members', 'Roles']);
    expect(field(embed, 'Joined')).toBeUndefined();
    expect(field(embed, 'Time in server')).toBeUndefined();
    expect(field(embed, 'Roles')?.value).toBe('Member, Moderator');
  });

  it('should show unknown roles', () => {
    const embed = buildLeave(leaveView({ roles: null }));

    expect(field(embed, 'Roles')?.value).toBe('Unknown');
  });

  it('should cap roles', () => {
    const roles = Array.from({ length: 12 }, (_, index) => `Role ${index + 1}`);
    const value = field(buildLeave(leaveView({ roles })), 'Roles')?.value;

    expect(value?.endsWith(', +2 more')).toBe(true);
    expect(value).not.toContain('Role 11');
    expect(value?.split(', ')).toHaveLength(11);
  });

  it('should escape roles', () => {
    const embed = buildLeave(leaveView({ roles: ['*Admin*', '_Mod_'] }));

    expect(field(embed, 'Roles')?.value).toBe('\\*Admin\\*, \\_Mod\\_');
  });

  it('should include thumbnail, footer, and timestamp', () => {
    const embed = buildLeave(leaveView());

    expect(embed.data.thumbnail?.url).toBe(avatarUrl);
    expect(embed.data.footer?.text).toBe('Test Guild');
    expect(embed.data.timestamp).toBe(left.toISOString());
  });
});

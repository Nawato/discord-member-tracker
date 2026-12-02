import type { EmbedBuilder } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { buildMemberUpdate, type MemberUpdateView } from '../src/embeds/memberUpdate.js';

const occurredAt = new Date('2024-06-07T08:09:10.000Z');
const until = new Date('2024-06-07T09:09:10.000Z');
const userId = '123456789012345678';
const username = 'bad_*name*';
const avatarUrl = 'https://cdn.discordapp.com/avatars/123/current.png';
const beforeAvatar = 'https://cdn.discordapp.com/avatars/123/old.png';
const afterAvatar = 'https://cdn.discordapp.com/avatars/123/new.png';

function memberView(overrides: Partial<MemberUpdateView> = {}): MemberUpdateView {
  return {
    userId,
    username,
    avatarUrl,
    guildName: 'Test Guild',
    occurredAt,
    nickname: { before: 'Old*Nick*', after: 'New_Nick' },
    serverAvatar: { before: beforeAvatar, after: afterAvatar },
    roles: { added: ['*Admin*'], removed: ['_Mod_'] },
    timeout: { state: 'applied', until },
    ...overrides,
  };
}

function field(embed: EmbedBuilder, name: string) {
  return embed.data.fields?.find((entry) => entry.name === name);
}

function fieldNames(embed: EmbedBuilder): string[] {
  return embed.data.fields?.map((entry) => entry.name) ?? [];
}

describe('member update embed', () => {
  it('should use title and color', () => {
    const embed = buildMemberUpdate(memberView());

    expect(embed.data.title).toBe('Member updated');
    expect(embed.data.color).toBe(0x9b59b6);
  });

  it('should mention user and escape username', () => {
    const embed = buildMemberUpdate(memberView());

    expect(embed.data.description).toBe(`<@${userId}> (bad\\_\\*name\\*)`);
  });

  it('should render nickname with escaped values', () => {
    const embed = buildMemberUpdate(memberView());

    expect(field(embed, 'Nickname')?.value).toBe('Old\\*Nick\\* → New\\_Nick');
  });

  it('should render none for missing nickname values', () => {
    const embed = buildMemberUpdate(memberView({ nickname: { before: null, after: 'New Nick' } }));

    expect(field(embed, 'Nickname')?.value).toBe('None → New Nick');
  });

  it('should render server avatar links', () => {
    const embed = buildMemberUpdate(memberView());

    expect(field(embed, 'Server avatar')?.value).toBe(
      `[before](${beforeAvatar}) → [after](${afterAvatar})`,
    );
  });

  it('should render set and removed server avatars', () => {
    const set = buildMemberUpdate(
      memberView({ serverAvatar: { before: null, after: afterAvatar } }),
    );
    const removed = buildMemberUpdate(
      memberView({ serverAvatar: { before: beforeAvatar, after: null } }),
    );

    expect(field(set, 'Server avatar')?.value).toBe('Set');
    expect(field(removed, 'Server avatar')?.value).toBe('Removed');
  });

  it('should render added and removed roles', () => {
    const embed = buildMemberUpdate(memberView());

    expect(field(embed, 'Roles')?.value).toBe('Added: \\*Admin\\*\nRemoved: \\_Mod\\_');
  });

  it('should render only added roles', () => {
    const embed = buildMemberUpdate(
      memberView({ roles: { added: ['Member', 'Moderator'], removed: [] } }),
    );

    expect(field(embed, 'Roles')?.value).toBe('Added: Member, Moderator');
  });

  it('should truncate roles to the field limit', () => {
    const roles = Array.from({ length: 10 }, () => 'x'.repeat(120));
    const embed = buildMemberUpdate(memberView({ roles: { added: roles, removed: roles } }));
    const value = field(embed, 'Roles')?.value ?? '';

    expect(value.startsWith('Added: ')).toBe(true);
    expect(value.length).toBeLessThanOrEqual(1024);
    expect(value.endsWith('…')).toBe(true);
  });

  it('should render an applied timeout', () => {
    const embed = buildMemberUpdate(memberView());
    const seconds = Math.floor(until.getTime() / 1000);

    expect(field(embed, 'Timeout')?.value).toBe(`Until <t:${seconds}:F>`);
  });

  it('should render a removed timeout', () => {
    const embed = buildMemberUpdate(memberView({ timeout: { state: 'removed', until: null } }));

    expect(field(embed, 'Timeout')?.value).toBe('Removed');
  });

  it('should render an expired timeout', () => {
    const embed = buildMemberUpdate(memberView({ timeout: { state: 'expired', until: null } }));

    expect(field(embed, 'Timeout')?.value).toBe('Expired');
  });

  it('should render timeout actor and reason', () => {
    const embed = buildMemberUpdate(
      memberView({
        timeoutActor: { id: '234567890123456789', name: 'Mod_*Name*' },
        timeoutReason: 'Too _loud_',
      }),
    );
    const seconds = Math.floor(until.getTime() / 1000);

    expect(field(embed, 'Timeout')?.value).toBe(
      `Until <t:${seconds}:F>\nBy <@234567890123456789> (Mod\\_\\*Name\\*)\nReason: Too \\_loud\\_`,
    );
  });

  it('should render timeout actor without name', () => {
    const embed = buildMemberUpdate(
      memberView({ timeoutActor: { id: '234567890123456789', name: '' } }),
    );
    const seconds = Math.floor(until.getTime() / 1000);

    expect(field(embed, 'Timeout')?.value).toBe(`Until <t:${seconds}:F>\nBy <@234567890123456789>`);
  });

  it('should omit absent timeout actor and reason', () => {
    const embed = buildMemberUpdate(memberView({ timeoutActor: null, timeoutReason: null }));
    const seconds = Math.floor(until.getTime() / 1000);

    expect(field(embed, 'Timeout')?.value).toBe(`Until <t:${seconds}:F>`);
  });

  it('should truncate timeout details to the field limit', () => {
    const embed = buildMemberUpdate(memberView({ timeoutReason: 'x'.repeat(2000) }));
    const value = field(embed, 'Timeout')?.value ?? '';

    expect(value.startsWith('Until ')).toBe(true);
    expect(value.length).toBeLessThanOrEqual(1024);
    expect(value.endsWith('…')).toBe(true);
  });

  it('should render started and ended boosts', () => {
    const started = buildMemberUpdate(memberView({ boost: { state: 'started' } }));
    const ended = buildMemberUpdate(memberView({ boost: { state: 'ended' } }));

    expect(field(started, 'Boost')?.value).toBe('Started');
    expect(field(ended, 'Boost')?.value).toBe('Ended');
  });

  it('should render completed screening', () => {
    const embed = buildMemberUpdate(memberView({ screening: true }));

    expect(field(embed, 'Screening')?.value).toBe('Completed');
  });

  it('should omit inactive screening', () => {
    const embed = buildMemberUpdate(memberView({ screening: false }));

    expect(field(embed, 'Screening')).toBeUndefined();
  });

  it('should omit optional fields when absent', () => {
    const embed = buildMemberUpdate(
      memberView({
        nickname: undefined,
        serverAvatar: undefined,
        roles: undefined,
        timeout: undefined,
      }),
    );

    expect(fieldNames(embed)).toEqual([]);
  });

  it('should include thumbnail, footer, and timestamp', () => {
    const embed = buildMemberUpdate(memberView());

    expect(embed.data.thumbnail?.url).toBe(avatarUrl);
    expect(embed.data.footer?.text).toBe('Test Guild');
    expect(embed.data.timestamp).toBe(occurredAt.toISOString());
  });
});

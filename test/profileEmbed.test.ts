import type { EmbedBuilder } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { buildProfile, type ProfileView } from '../src/embeds/profile.js';

const occurredAt = new Date('2024-03-04T05:06:07.000Z');
const userId = '123456789012345678';
const username = 'bad_*name*';
const avatarUrl = 'https://cdn.discordapp.com/avatars/123/current.png';
const beforeAvatar = 'https://cdn.discordapp.com/avatars/123/old.png';
const afterAvatar = 'https://cdn.discordapp.com/avatars/123/new.png';

function profileView(overrides: Partial<ProfileView> = {}): ProfileView {
  return {
    userId,
    username,
    avatarUrl,
    changes: [{ label: 'Username', before: 'Old_Name', after: 'New*Name*' }],
    guildName: 'Test Guild',
    occurredAt,
    ...overrides,
  };
}

function field(embed: EmbedBuilder, name: string) {
  return embed.data.fields?.find((entry) => entry.name === name);
}

function fieldNames(embed: EmbedBuilder): string[] {
  return embed.data.fields?.map((entry) => entry.name) ?? [];
}

describe('profile embed', () => {
  it('should use title and color', () => {
    const embed = buildProfile(profileView());

    expect(embed.data.title).toBe('Profile updated');
    expect(embed.data.color).toBe(0x5865f2);
  });

  it('should mention user and escape username', () => {
    const embed = buildProfile(profileView());

    expect(embed.data.description).toBe(`<@${userId}> (bad\\_\\*name\\*)`);
  });

  it('should include a field per change', () => {
    const embed = buildProfile(
      profileView({
        changes: [
          { label: 'Username', before: 'Old_Name', after: 'New*Name*' },
          { label: 'Display name', before: null, after: 'New Name' },
        ],
      }),
    );

    expect(fieldNames(embed)).toEqual(['Username', 'Display name']);
    expect(field(embed, 'Username')?.value).toBe('Old\\_Name → New\\*Name\\*');
    expect(field(embed, 'Display name')?.value).toBe('None → New Name');
  });

  it('should show none for removed values', () => {
    const embed = buildProfile(
      profileView({ changes: [{ label: 'Display name', before: 'Old Name', after: null }] }),
    );

    expect(field(embed, 'Display name')?.value).toBe('Old Name → None');
  });

  it('should show avatar links', () => {
    const embed = buildProfile(
      profileView({ avatar: { before: beforeAvatar, after: afterAvatar } }),
    );

    expect(fieldNames(embed)).toEqual(['Username', 'Avatar']);
    expect(field(embed, 'Avatar')?.value).toBe(
      `[before](${beforeAvatar}) → [after](${afterAvatar})`,
    );
  });

  it('should show none for missing avatar', () => {
    const partial = buildProfile(profileView({ avatar: { before: null, after: afterAvatar } }));
    const both = buildProfile(profileView({ avatar: { before: null, after: null } }));

    expect(field(partial, 'Avatar')?.value).toBe(`None → [after](${afterAvatar})`);
    expect(field(both, 'Avatar')?.value).toBe('None → None');
  });

  it('should omit avatar field when not provided', () => {
    const embed = buildProfile(profileView());

    expect(fieldNames(embed)).toEqual(['Username']);
  });

  it('should include thumbnail, footer, and timestamp', () => {
    const embed = buildProfile(profileView());

    expect(embed.data.thumbnail?.url).toBe(avatarUrl);
    expect(embed.data.footer?.text).toBe('Test Guild');
    expect(embed.data.timestamp).toBe(occurredAt.toISOString());
  });
});

import type { EmbedBuilder } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { buildModeration, type ModerationView } from '../src/embeds/moderation.js';

const occurredAt = new Date('2024-06-07T08:09:10.000Z');
const userId = '123456789012345678';
const username = 'bad_*name*';
const avatarUrl = 'https://cdn.discordapp.com/avatars/123/current.png';

function moderationView(overrides: Partial<ModerationView> = {}): ModerationView {
  return {
    action: 'kick',
    userId,
    username,
    avatarUrl,
    guildName: 'Test Guild',
    occurredAt,
    moderator: { id: '987654321098765432', name: 'Mod_*Name*' },
    reason: 'Spam_*links*',
    ...overrides,
  };
}

function field(embed: EmbedBuilder, name: string) {
  return embed.data.fields?.find((entry) => entry.name === name);
}

describe('moderation embed', () => {
  it('should use kick title and color', () => {
    const embed = buildModeration(moderationView({ action: 'kick' }));

    expect(embed.data.title).toBe('Member kicked');
    expect(embed.data.color).toBe(0xfaa61a);
  });

  it('should use ban title and color', () => {
    const embed = buildModeration(moderationView({ action: 'ban' }));

    expect(embed.data.title).toBe('Member banned');
    expect(embed.data.color).toBe(0xed4245);
  });

  it('should use unban title and color', () => {
    const embed = buildModeration(moderationView({ action: 'unban' }));

    expect(embed.data.title).toBe('Member unbanned');
    expect(embed.data.color).toBe(0x57f287);
  });

  it('should mention user and escape username', () => {
    const embed = buildModeration(moderationView());

    expect(embed.data.description).toBe(`<@${userId}> (bad\\_\\*name\\*)`);
  });

  it('should render moderator mention and escaped name', () => {
    const embed = buildModeration(moderationView());

    expect(field(embed, 'Moderator')?.value).toBe('<@987654321098765432> (Mod\\_\\*Name\\*)');
  });

  it('should render moderator without name', () => {
    const embed = buildModeration(
      moderationView({ moderator: { id: '987654321098765432', name: '' } }),
    );

    expect(field(embed, 'Moderator')?.value).toBe('<@987654321098765432>');
  });

  it('should render unknown moderator', () => {
    const missing = buildModeration(moderationView({ moderator: null }));
    const absent = buildModeration(moderationView({ moderator: undefined }));

    expect(field(missing, 'Moderator')?.value).toBe('Unknown');
    expect(field(absent, 'Moderator')?.value).toBe('Unknown');
  });

  it('should render reason and escape it', () => {
    const embed = buildModeration(moderationView());

    expect(field(embed, 'Reason')?.value).toBe('Spam\\_\\*links\\*');
  });

  it('should render none for missing reason', () => {
    const missing = buildModeration(moderationView({ reason: null }));
    const empty = buildModeration(moderationView({ reason: '' }));

    expect(field(missing, 'Reason')?.value).toBe('None');
    expect(field(empty, 'Reason')?.value).toBe('None');
  });

  it('should truncate long reason to the field limit', () => {
    const embed = buildModeration(moderationView({ reason: 'x'.repeat(2000) }));
    const value = field(embed, 'Reason')?.value ?? '';

    expect(value.length).toBeLessThanOrEqual(1024);
    expect(value.endsWith('…')).toBe(true);
  });

  it('should include thumbnail, footer, and timestamp', () => {
    const embed = buildModeration(moderationView());

    expect(embed.data.thumbnail?.url).toBe(avatarUrl);
    expect(embed.data.footer?.text).toBe('Test Guild');
    expect(embed.data.timestamp).toBe(occurredAt.toISOString());
  });
});

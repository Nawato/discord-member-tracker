import { EmbedBuilder, type Guild, type GuildMember, PermissionFlagsBits } from 'discord.js';
import { describe, expect, it, vi } from 'vitest';
import { checkChannel, sendLog } from '../src/lib/logChannel.js';

const channelId = 'channel-1';

type FakeChannel = {
  isTextBased(): boolean;
  permissionsFor(member: GuildMember): { has(flag: bigint): boolean };
  send(options: unknown): Promise<unknown>;
};

const allPermissions = [
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.SendMessages,
  PermissionFlagsBits.EmbedLinks,
] as const;

function buildChannel(
  options: {
    text?: boolean;
    permissions?: readonly bigint[];
    send?: (options: unknown) => Promise<unknown>;
  } = {},
): FakeChannel {
  return {
    isTextBased: () => options.text ?? true,
    permissionsFor: () => ({
      has: (flag) => (options.permissions ?? allPermissions).includes(flag),
    }),
    send: options.send ?? (async () => undefined),
  };
}

function buildGuild(channel: FakeChannel | null): Guild {
  const me = { id: 'bot-1' } as GuildMember;
  return {
    id: 'guild-1',
    name: 'Test Guild',
    channels: { fetch: async () => channel },
    members: { me, fetchMe: async () => me },
  } as unknown as Guild;
}

describe('logChannel', () => {
  it('should send embed without mentions', async () => {
    const sent: unknown[] = [];
    const channel = buildChannel({
      send: async (options) => {
        sent.push(options);
      },
    });
    const embed = new EmbedBuilder().setTitle('Hello');

    await sendLog(buildGuild(channel), channelId, embed);

    expect(sent).toEqual([{ embeds: [embed], allowedMentions: { parse: [] } }]);
  });

  it('should accept valid channel', async () => {
    await expect(checkChannel(buildGuild(buildChannel()), channelId)).resolves.toEqual({
      ok: true,
    });
  });

  it('should reject missing channel', async () => {
    const result = await checkChannel(buildGuild(null), channelId);

    expect(result).toEqual({ ok: false, reason: 'Log channel does not exist' });
  });

  it('should reject non-text channel', async () => {
    const result = await checkChannel(buildGuild(buildChannel({ text: false })), channelId);

    expect(result).toEqual({ ok: false, reason: 'Log channel is not a text channel' });
  });

  it('should reject missing permissions', async () => {
    const cases = [
      ['View Channel', PermissionFlagsBits.ViewChannel],
      ['Send Messages', PermissionFlagsBits.SendMessages],
      ['Embed Links', PermissionFlagsBits.EmbedLinks],
    ] as const;

    for (const [name, flag] of cases) {
      const permissions = allPermissions.filter((permission) => permission !== flag);
      const result = await checkChannel(buildGuild(buildChannel({ permissions })), channelId);

      expect(result).toEqual({ ok: false, reason: `Bot lacks ${name} in log channel` });
    }
  });

  it('should reject unfetchable channel', async () => {
    const guild = {
      id: 'guild-1',
      name: 'Test Guild',
      channels: {
        fetch: async () => {
          throw new Error('unknown channel');
        },
      },
      members: { me: {} as GuildMember },
    } as unknown as Guild;

    const result = await checkChannel(guild, channelId);

    expect(result).toEqual({ ok: false, reason: 'Log channel could not be fetched' });
  });

  it('should fetch bot member when uncached', async () => {
    const me = { id: 'bot-1' } as GuildMember;
    const fetchMe = vi.fn(async () => me);
    const guild = {
      id: 'guild-1',
      name: 'Test Guild',
      channels: { fetch: async () => buildChannel() },
      members: { me: null, fetchMe },
    } as unknown as Guild;

    await expect(checkChannel(guild, channelId)).resolves.toEqual({ ok: true });
    expect(fetchMe).toHaveBeenCalledTimes(1);
  });

  it('should refresh partial bot member', async () => {
    const me = { id: 'bot-1', partial: true } as unknown as GuildMember;
    const full = { id: 'bot-1', partial: false } as GuildMember;
    const fetchMe = vi.fn(async () => full);
    const guild = {
      id: 'guild-1',
      name: 'Test Guild',
      channels: { fetch: async () => buildChannel() },
      members: { me, fetchMe },
    } as unknown as Guild;

    await expect(checkChannel(guild, channelId)).resolves.toEqual({ ok: true });
    expect(fetchMe).toHaveBeenCalledTimes(1);
  });

  it('should throw for invalid channel', async () => {
    await expect(sendLog(buildGuild(null), channelId, new EmbedBuilder())).rejects.toThrow(
      'Log channel does not exist',
    );
  });
});

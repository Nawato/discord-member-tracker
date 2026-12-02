import {
  type EmbedBuilder,
  type Guild,
  type GuildBasedChannel,
  type GuildMember,
  type GuildTextBasedChannel,
  PermissionFlagsBits,
} from 'discord.js';

const required = [
  { name: 'View Channel', flag: PermissionFlagsBits.ViewChannel },
  { name: 'Send Messages', flag: PermissionFlagsBits.SendMessages },
  { name: 'Embed Links', flag: PermissionFlagsBits.EmbedLinks },
] as const;

type CheckedChannel = { ok: true; channel: GuildTextBasedChannel } | { ok: false; reason: string };

async function resolveMe(guild: Guild): Promise<GuildMember | null> {
  const cached = guild.members.me;
  if (cached && !cached.partial) {
    return cached;
  }

  try {
    return await guild.members.fetchMe();
  } catch {
    return null;
  }
}

async function resolveChannel(guild: Guild, channelId: string): Promise<CheckedChannel> {
  let fetched: GuildBasedChannel | null;
  try {
    fetched = await guild.channels.fetch(channelId);
  } catch {
    return { ok: false, reason: 'Log channel could not be fetched' };
  }

  if (!fetched) {
    return { ok: false, reason: 'Log channel does not exist' };
  }
  if (!fetched.isTextBased()) {
    return { ok: false, reason: 'Log channel is not a text channel' };
  }

  const me = await resolveMe(guild);
  if (!me) {
    return { ok: false, reason: `Bot member is unavailable in ${guild.name}` };
  }

  const permissions = fetched.permissionsFor(me);
  if (!permissions) {
    return { ok: false, reason: 'Cannot read bot permissions in log channel' };
  }

  const missing = required.filter(({ flag }) => !permissions.has(flag)).map(({ name }) => name);
  if (missing.length > 0) {
    return { ok: false, reason: `Bot lacks ${missing.join(', ')} in log channel` };
  }

  return { ok: true, channel: fetched };
}

export async function checkChannel(
  guild: Guild,
  channelId: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const result = await resolveChannel(guild, channelId);
  return result.ok ? { ok: true } : { ok: false, reason: result.reason };
}

export async function sendLog(guild: Guild, channelId: string, embed: EmbedBuilder): Promise<void> {
  const result = await resolveChannel(guild, channelId);
  if (!result.ok) {
    throw new Error(result.reason);
  }

  await result.channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
}

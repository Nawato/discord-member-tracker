import type { GuildMember, PartialGuildMember } from 'discord.js';
import type { MemberSnapshot } from '../db/repositories/members.js';
import { buildLeave } from '../embeds/leave.js';
import type { TrackerDeps } from './join.js';

export async function handleLeave(
  member: GuildMember | PartialGuildMember,
  deps: TrackerDeps,
): Promise<void> {
  const settings = deps.settings.get(member.guild.id);
  if (!settings.enabled) {
    return;
  }

  const stored = deps.members.get(member.guild.id, member.user.id);
  const leftAt = new Date();
  const joinedAt = stored?.joinedAt ? new Date(stored.joinedAt) : (member.joinedAt ?? null);
  const username = member.user.username;
  const displayName = member.displayName;
  const avatarUrl = member.displayAvatarURL({ extension: 'png', size: 128 });

  const snapshot: MemberSnapshot = {
    guildId: member.guild.id,
    userId: member.user.id,
    joinedAt: joinedAt?.toISOString() ?? null,
    leftAt: leftAt.toISOString(),
    username,
    globalName: member.user.globalName,
    displayName,
    avatarUrl,
    isBot: member.user.bot,
    lastSeenAt: leftAt.toISOString(),
  };
  deps.members.upsert(snapshot);

  const channelId = settings.logChannelId;
  if (!channelId || !settings.logLeaves) {
    return;
  }
  if (snapshot.isBot && !settings.logBots) {
    return;
  }

  const roles = member.partial
    ? null
    : [...member.roles.cache.values()]
        .filter((role) => role.id !== member.guild.id)
        .map((role) => role.name);

  const embed = buildLeave({
    userId: snapshot.userId,
    username,
    avatarUrl,
    accountCreatedAt: member.user.createdAt,
    joinedAt,
    leftAt,
    memberCount: member.guild.memberCount,
    guildName: member.guild.name,
    roles,
  });

  try {
    await deps.send(member.guild, channelId, embed);
  } catch (error) {
    deps.logger.error(
      { err: error, guildId: snapshot.guildId, userId: snapshot.userId },
      'Failed to send leave log',
    );
  }
}

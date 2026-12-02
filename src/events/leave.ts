import type { GuildMember, PartialGuildMember } from 'discord.js';
import type { MemberSnapshot } from '../db/repositories/members.js';
import { buildLeave } from '../embeds/leave.js';
import { buildModeration } from '../embeds/moderation.js';
import { takeBan } from '../lib/recent.js';
import type { TrackerDeps } from './join.js';
import { auditModerator } from './moderation.js';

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

  if (
    deps.recentBans &&
    takeBan(deps.recentBans, member.guild.id, member.user.id, leftAt.getTime())
  ) {
    return;
  }

  if (!channelId || (snapshot.isBot && !settings.logBots)) {
    return;
  }

  if (settings.logModeration && deps.leaveAudit) {
    const leave = await deps.leaveAudit(
      member.guild,
      member.user.id,
      joinedAt?.getTime() ?? 0,
      leftAt.getTime(),
    );

    if (leave?.action === 'ban') {
      return;
    }

    if (leave) {
      const embed = buildModeration({
        action: 'kick',
        userId: snapshot.userId,
        username,
        avatarUrl,
        guildName: member.guild.name,
        occurredAt: leave.match.createdAt,
        moderator: auditModerator(leave.match),
        reason: leave.match.reason,
      });

      try {
        await deps.send(member.guild, channelId, embed);
      } catch (error) {
        deps.logger.error(
          { err: error, guildId: snapshot.guildId, userId: snapshot.userId },
          'Failed to send kick log',
        );
      }
      return;
    }
  }

  if (!settings.logLeaves) {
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

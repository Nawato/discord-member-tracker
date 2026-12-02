import type { EmbedBuilder, Guild, GuildMember } from 'discord.js';
import type { EventRepo } from '../db/repositories/events.js';
import type { MemberRepo, MemberSnapshot } from '../db/repositories/members.js';
import type { SettingsRepo } from '../db/repositories/settings.js';
import { buildJoin } from '../embeds/join.js';
import type { findAudit, findLeaveAction } from '../lib/audit.js';
import type { InviteInfo } from '../lib/invites.js';
import type { Logger } from '../lib/logger.js';
import { clearBan } from '../lib/recent.js';
import { record } from './record.js';

export type TrackerDeps = {
  settings: SettingsRepo;
  members: MemberRepo;
  send: (guild: Guild, channelId: string, embed: EmbedBuilder) => Promise<void>;
  logger: Logger;
  events?: EventRepo;
  audit?: typeof findAudit;
  leaveAudit?: typeof findLeaveAction;
  recentBans?: Map<string, number>;
  resolveInvite?: (guild: Guild) => Promise<InviteInfo | null>;
};

export async function handleJoin(member: GuildMember, deps: TrackerDeps): Promise<void> {
  if (deps.recentBans) {
    clearBan(deps.recentBans, member.guild.id, member.user.id);
  }

  const settings = deps.settings.get(member.guild.id);
  if (!settings.enabled) {
    return;
  }

  const now = new Date();
  const joinedAt = member.joinedAt ?? now;
  const username = member.user.username;
  const displayName = member.displayName;
  const avatarUrl = member.displayAvatarURL({ extension: 'png', size: 128 });

  const snapshot: MemberSnapshot = {
    guildId: member.guild.id,
    userId: member.user.id,
    joinedAt: joinedAt.toISOString(),
    leftAt: null,
    username,
    globalName: member.user.globalName,
    displayName,
    avatarUrl,
    isBot: member.user.bot,
    lastSeenAt: now.toISOString(),
  };
  deps.members.upsert(snapshot);

  if (!settings.logJoins) {
    return;
  }
  if (snapshot.isBot && !settings.logBots) {
    return;
  }

  record(deps, snapshot.guildId, snapshot.userId, 'join', {}, undefined, now);

  const channelId = settings.logChannelId;
  if (!channelId) {
    return;
  }

  let invite: InviteInfo | null | undefined;
  if (settings.logInvites && deps.resolveInvite) {
    try {
      invite = await deps.resolveInvite(member.guild);
    } catch (error) {
      deps.logger.error(
        { err: error, guildId: snapshot.guildId, userId: snapshot.userId },
        'Failed to resolve join invite',
      );
      invite = null;
    }
  }

  const embed = buildJoin({
    userId: snapshot.userId,
    username,
    avatarUrl,
    accountCreatedAt: member.user.createdAt,
    joinedAt,
    memberCount: member.guild.memberCount,
    guildName: member.guild.name,
    invite,
  });

  try {
    await deps.send(member.guild, channelId, embed);
  } catch (error) {
    deps.logger.error(
      { err: error, guildId: snapshot.guildId, userId: snapshot.userId },
      'Failed to send join log',
    );
  }
}

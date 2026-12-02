import type { GuildMember, PartialGuildMember } from 'discord.js';
import { buildMemberUpdate, type MemberUpdateView } from '../embeds/memberUpdate.js';
import {
  diffBoost,
  diffName,
  diffRoles,
  diffScreening,
  diffTimeout,
  type RoleChange,
} from '../lib/diff.js';
import type { TrackerDeps } from './join.js';
import { auditModerator } from './moderation.js';
import { record } from './record.js';

type RoleEntry = { id: string; name: string };

function roleEntries(member: GuildMember | PartialGuildMember): RoleEntry[] {
  return [...member.roles.cache.values()]
    .filter((role) => role.id !== member.guild.id)
    .map((role) => ({ id: role.id, name: role.name }));
}

function resolveRoleNames(entries: RoleEntry[], ids: string[]): string[] {
  const names = new Map(entries.map((entry) => [entry.id, entry.name]));
  return [...new Set(ids.map((id) => names.get(id) ?? id))];
}

function diffMemberRoles(
  oldMember: GuildMember | PartialGuildMember,
  newMember: GuildMember,
): RoleChange | null {
  const oldRoles = roleEntries(oldMember);
  const newRoles = roleEntries(newMember);
  const change = diffRoles(
    oldRoles.map((role) => role.id),
    newRoles.map((role) => role.id),
  );

  if (!change) {
    return null;
  }

  return {
    added: resolveRoleNames(newRoles, change.added),
    removed: resolveRoleNames(oldRoles, change.removed),
  };
}

export async function handleMemberUpdate(
  oldMember: GuildMember | PartialGuildMember,
  newMember: GuildMember,
  deps: TrackerDeps,
): Promise<void> {
  const settings = deps.settings.get(newMember.guild.id);
  if (!settings.enabled) {
    return;
  }

  const now = new Date();
  const userId = newMember.user.id;
  const username = newMember.user.username;
  const avatarUrl = newMember.displayAvatarURL({ extension: 'png', size: 128 });

  deps.members.updateProfile(newMember.guild.id, userId, {
    username,
    globalName: newMember.user.globalName,
    displayName: newMember.displayName,
    avatarUrl,
    lastSeenAt: now.toISOString(),
  });

  if (newMember.user.bot && !settings.logBots) {
    return;
  }

  if (oldMember.partial) {
    return;
  }

  const nickname = settings.logProfile ? diffName(oldMember.nickname, newMember.nickname) : null;

  const avatar = settings.logProfile ? diffName(oldMember.avatar, newMember.avatar) : null;
  const serverAvatar = avatar
    ? {
        before:
          avatar.before === null ? null : oldMember.avatarURL({ extension: 'png', size: 128 }),
        after: avatar.after === null ? null : newMember.avatarURL({ extension: 'png', size: 128 }),
      }
    : null;

  const roles = settings.logRoles ? diffMemberRoles(oldMember, newMember) : null;

  const timeout = settings.logModeration
    ? diffTimeout(
        oldMember.communicationDisabledUntilTimestamp,
        newMember.communicationDisabledUntilTimestamp,
      )
    : null;

  const boost = settings.logBoosts
    ? diffBoost(oldMember.premiumSinceTimestamp, newMember.premiumSinceTimestamp)
    : null;

  const screening = settings.logJoins ? diffScreening(oldMember.pending, newMember.pending) : null;

  if (!nickname && !serverAvatar && !roles && !timeout && !boost && !screening) {
    return;
  }

  let timeoutActor: { id: string; name: string } | null = null;
  let timeoutReason: string | null = null;

  if (timeout && timeout.state !== 'expired' && deps.audit) {
    const match = await deps.audit(newMember.guild, 'timeout', userId, now.getTime(), {
      fresh: true,
      timeoutState: timeout.state,
    });
    timeoutActor = auditModerator(match);
    timeoutReason = match?.reason ?? null;
  }

  const categories: string[] = [];
  if (nickname) {
    categories.push('nickname');
  }
  if (serverAvatar) {
    categories.push('serverAvatar');
  }
  if (roles) {
    categories.push('roles');
  }
  if (timeout) {
    categories.push('timeout');
  }
  if (boost) {
    categories.push('boost');
  }
  if (screening) {
    categories.push('screening');
  }

  const details: Record<string, unknown> = { categories };
  if (timeoutReason !== null) {
    details.timeoutReason = timeoutReason;
  }

  record(deps, newMember.guild.id, userId, 'member', details, timeoutActor?.id, now);

  const channelId = settings.logChannelId;
  if (!channelId) {
    return;
  }

  const view: MemberUpdateView = {
    userId,
    username,
    avatarUrl,
    guildName: newMember.guild.name,
    occurredAt: now,
    nickname: nickname ?? undefined,
    serverAvatar: serverAvatar ?? undefined,
    roles: roles ?? undefined,
    timeout: timeout ?? undefined,
    boost: boost ?? undefined,
    screening: screening ?? undefined,
    timeoutActor,
    timeoutReason,
  };

  try {
    await deps.send(newMember.guild, channelId, buildMemberUpdate(view));
  } catch (error) {
    deps.logger.error(
      { err: error, guildId: newMember.guild.id, userId },
      'Failed to send member update log',
    );
  }
}

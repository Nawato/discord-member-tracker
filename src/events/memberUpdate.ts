import type { GuildMember, PartialGuildMember } from 'discord.js';
import { buildMemberUpdate, type MemberUpdateView } from '../embeds/memberUpdate.js';
import { diffName, diffRoles, diffTimeout, type RoleChange } from '../lib/diff.js';
import type { TrackerDeps } from './join.js';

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

  const channelId = settings.logChannelId;
  if (!channelId || (!nickname && !serverAvatar && !roles && !timeout)) {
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

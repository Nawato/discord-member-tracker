import type { Client, User } from 'discord.js';
import { buildProfile, type ProfileView } from '../embeds/profile.js';
import { diffName, diffProfile } from '../lib/diff.js';
import type { TrackerDeps } from './join.js';
import { record } from './record.js';

export async function handleUserUpdate(
  oldUser: User | null,
  newUser: User,
  client: Client,
  deps: TrackerDeps,
): Promise<void> {
  if (oldUser === null) {
    return;
  }

  const changes = diffProfile(oldUser, newUser);
  const avatar = diffName(oldUser.avatar, newUser.avatar);
  if (changes.length === 0 && avatar === null) {
    return;
  }

  const occurredAt = new Date();
  const userId = newUser.id;
  const username = newUser.username;
  const avatarUrl = newUser.displayAvatarURL({ extension: 'png', size: 128 });
  const avatarChange = avatar
    ? {
        before: avatar.before === null ? null : oldUser.avatarURL({ extension: 'png', size: 128 }),
        after: avatar.after === null ? null : newUser.avatarURL({ extension: 'png', size: 128 }),
      }
    : null;

  for (const guild of client.guilds.cache.values()) {
    let member = guild.members.cache.get(userId);

    if (!member) {
      const stored = deps.members.get(guild.id, userId);
      if (!stored || stored.leftAt !== null) {
        continue;
      }
    }

    const settings = deps.settings.get(guild.id);
    if (!settings.enabled) {
      continue;
    }

    if (!member) {
      try {
        member = await guild.members.fetch(userId);
      } catch {
        continue;
      }
    }

    deps.members.updateProfile(guild.id, userId, {
      username,
      globalName: newUser.globalName,
      displayName: member.displayName,
      avatarUrl: member.displayAvatarURL({ extension: 'png', size: 128 }),
      lastSeenAt: occurredAt.toISOString(),
    });

    if (!settings.logProfile) {
      continue;
    }
    if (newUser.bot && !settings.logBots) {
      continue;
    }

    record(
      deps,
      guild.id,
      userId,
      'profile',
      {
        labels: changes.map((change) => change.label),
        avatar: avatar !== null,
      },
      undefined,
      occurredAt,
    );

    const channelId = settings.logChannelId;
    if (!channelId) {
      continue;
    }

    const view: ProfileView = {
      userId,
      username,
      avatarUrl,
      changes,
      avatar: avatarChange ?? undefined,
      guildName: guild.name,
      occurredAt,
    };

    try {
      await deps.send(guild, channelId, buildProfile(view));
    } catch (error) {
      deps.logger.error({ err: error, guildId: guild.id, userId }, 'Failed to send profile log');
    }
  }
}

import type { GuildBan } from 'discord.js';
import { buildModeration } from '../embeds/moderation.js';
import type { AuditMatch } from '../lib/audit.js';
import { clearBan, markBan } from '../lib/recent.js';
import type { TrackerDeps } from './join.js';
import { record } from './record.js';

export function auditModerator(match: AuditMatch | null): { id: string; name: string } | null {
  if (!match?.executorId) {
    return null;
  }

  return { id: match.executorId, name: match.executorName ?? '' };
}

export async function handleBan(ban: GuildBan, deps: TrackerDeps): Promise<void> {
  const settings = deps.settings.get(ban.guild.id);
  if (!settings.enabled || !settings.logModeration) {
    return;
  }
  if (ban.user.bot && !settings.logBots) {
    return;
  }

  if (deps.recentBans) {
    markBan(deps.recentBans, ban.guild.id, ban.user.id);
  }

  const now = new Date();
  const match = deps.audit
    ? await deps.audit(ban.guild, 'ban', ban.user.id, now.getTime(), { fresh: true })
    : null;
  const reason = match?.reason ?? ban.reason;
  const occurredAt = match?.createdAt ?? now;

  record(deps, ban.guild.id, ban.user.id, 'ban', { reason }, match?.executorId, occurredAt);

  const channelId = settings.logChannelId;
  if (!channelId) {
    return;
  }

  const embed = buildModeration({
    action: 'ban',
    userId: ban.user.id,
    username: ban.user.username,
    avatarUrl: ban.user.displayAvatarURL({ extension: 'png', size: 128 }),
    guildName: ban.guild.name,
    occurredAt,
    moderator: auditModerator(match),
    reason,
  });

  try {
    await deps.send(ban.guild, channelId, embed);
  } catch (error) {
    deps.logger.error(
      { err: error, guildId: ban.guild.id, userId: ban.user.id },
      'Failed to send ban log',
    );
  }
}

export async function handleUnban(ban: GuildBan, deps: TrackerDeps): Promise<void> {
  if (deps.recentBans) {
    clearBan(deps.recentBans, ban.guild.id, ban.user.id);
  }

  const settings = deps.settings.get(ban.guild.id);
  if (!settings.enabled || !settings.logModeration) {
    return;
  }
  if (ban.user.bot && !settings.logBots) {
    return;
  }

  const now = new Date();
  const match = deps.audit
    ? await deps.audit(ban.guild, 'unban', ban.user.id, now.getTime(), { fresh: true })
    : null;
  const reason = match?.reason ?? null;
  const occurredAt = match?.createdAt ?? now;

  record(deps, ban.guild.id, ban.user.id, 'unban', { reason }, match?.executorId, occurredAt);

  const channelId = settings.logChannelId;
  if (!channelId) {
    return;
  }

  const embed = buildModeration({
    action: 'unban',
    userId: ban.user.id,
    username: ban.user.username,
    avatarUrl: ban.user.displayAvatarURL({ extension: 'png', size: 128 }),
    guildName: ban.guild.name,
    occurredAt,
    moderator: auditModerator(match),
    reason,
  });

  try {
    await deps.send(ban.guild, channelId, embed);
  } catch (error) {
    deps.logger.error(
      { err: error, guildId: ban.guild.id, userId: ban.user.id },
      'Failed to send unban log',
    );
  }
}

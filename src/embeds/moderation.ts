import { EmbedBuilder } from 'discord.js';
import { escapeName, truncate } from '../lib/format.js';

export type ModerationAction = 'kick' | 'ban' | 'unban';
export type ModerationView = {
  action: ModerationAction;
  userId: string;
  username: string;
  avatarUrl: string;
  guildName: string;
  occurredAt: Date;
  moderator?: { id: string; name: string } | null;
  reason?: string | null;
};

const MAX_FIELD = 1024;

const TITLES: Record<ModerationAction, string> = {
  kick: 'Member kicked',
  ban: 'Member banned',
  unban: 'Member unbanned',
};

const COLORS: Record<ModerationAction, number> = {
  kick: 0xfaa61a,
  ban: 0xed4245,
  unban: 0x57f287,
};

function moderatorValue(moderator: ModerationView['moderator']): string {
  if (!moderator) {
    return 'Unknown';
  }

  return moderator.name === ''
    ? `<@${moderator.id}>`
    : `<@${moderator.id}> (${escapeName(moderator.name)})`;
}

export function buildModeration(view: ModerationView): EmbedBuilder {
  const moderator = moderatorValue(view.moderator);
  const reason = view.reason ? escapeName(view.reason) : 'None';

  return new EmbedBuilder()
    .setTitle(TITLES[view.action])
    .setColor(COLORS[view.action])
    .setDescription(`<@${view.userId}> (${escapeName(view.username)})`)
    .setFields(
      { name: 'Moderator', value: truncate(moderator, MAX_FIELD) },
      { name: 'Reason', value: truncate(reason, MAX_FIELD) },
    )
    .setThumbnail(view.avatarUrl)
    .setFooter({ text: view.guildName })
    .setTimestamp(view.occurredAt);
}

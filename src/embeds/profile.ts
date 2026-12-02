import { EmbedBuilder } from 'discord.js';
import type { ProfileChange } from '../lib/diff.js';
import { escapeName } from '../lib/format.js';

export type ProfileView = {
  userId: string;
  username: string;
  avatarUrl: string;
  changes: ProfileChange[];
  avatar?: { before: string | null; after: string | null };
  guildName: string;
  occurredAt: Date;
};

function formatName(value: string | null): string {
  return value === null ? 'None' : escapeName(value);
}

function formatLink(label: 'before' | 'after', url: string | null): string {
  return url === null ? 'None' : `[${label}](${url})`;
}

function formatAvatar(before: string | null, after: string | null): string {
  return `${formatLink('before', before)} → ${formatLink('after', after)}`;
}

export function buildProfile(view: ProfileView): EmbedBuilder {
  const fields: { name: string; value: string }[] = view.changes.map((change) => ({
    name: change.label,
    value: `${formatName(change.before)} → ${formatName(change.after)}`,
  }));

  if (view.avatar) {
    fields.push({
      name: 'Avatar',
      value: formatAvatar(view.avatar.before, view.avatar.after),
    });
  }

  return new EmbedBuilder()
    .setTitle('Profile updated')
    .setColor(0x5865f2)
    .setDescription(`<@${view.userId}> (${escapeName(view.username)})`)
    .setFields(fields)
    .setThumbnail(view.avatarUrl)
    .setFooter({ text: view.guildName })
    .setTimestamp(view.occurredAt);
}

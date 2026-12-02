import { EmbedBuilder } from 'discord.js';
import type { BoostChange, NameChange, RoleChange, TimeoutChange } from '../lib/diff.js';
import { escapeName, roleList, timestamp, truncate } from '../lib/format.js';

export type MemberUpdateView = {
  userId: string;
  username: string;
  avatarUrl: string;
  guildName: string;
  occurredAt: Date;
  nickname?: NameChange;
  serverAvatar?: { before: string | null; after: string | null };
  roles?: RoleChange;
  timeout?: TimeoutChange;
  boost?: BoostChange;
  screening?: boolean;
  timeoutActor?: { id: string; name: string } | null;
  timeoutReason?: string | null;
};

const MAX_FIELD = 1024;

function formatName(value: string | null): string {
  return value === null ? 'None' : escapeName(value);
}

function nameValue(change: NameChange): string {
  return `${formatName(change.before)} → ${formatName(change.after)}`;
}

function formatLink(label: 'before' | 'after', url: string | null): string {
  return url === null ? 'None' : `[${label}](${url})`;
}

function avatarValue(before: string | null, after: string | null): string {
  if (before === null && after === null) {
    return 'None';
  }
  if (before === null) {
    return 'Set';
  }
  if (after === null) {
    return 'Removed';
  }

  return `${formatLink('before', before)} → ${formatLink('after', after)}`;
}

function rolesValue(change: RoleChange): string {
  const parts: string[] = [];

  if (change.added.length > 0) {
    parts.push(`Added: ${roleList(change.added)}`);
  }
  if (change.removed.length > 0) {
    parts.push(`Removed: ${roleList(change.removed)}`);
  }

  return parts.length === 0 ? 'None' : parts.join('\n');
}

function timeoutValue(
  change: TimeoutChange,
  actor: MemberUpdateView['timeoutActor'],
  reason: MemberUpdateView['timeoutReason'],
): string {
  let value: string;

  if (change.state === 'applied') {
    value = change.until === null ? 'Applied' : `Until ${timestamp(change.until, 'F')}`;
  } else {
    value = change.state === 'removed' ? 'Removed' : 'Expired';
  }

  const lines = [value];

  if (actor) {
    const name = actor.name === '' ? '' : ` (${escapeName(actor.name)})`;
    lines.push(`By <@${actor.id}>${name}`);
  }
  if (reason) {
    lines.push(`Reason: ${escapeName(reason)}`);
  }

  return lines.join('\n');
}

export function buildMemberUpdate(view: MemberUpdateView): EmbedBuilder {
  const fields: { name: string; value: string }[] = [];

  if (view.nickname) {
    fields.push({ name: 'Nickname', value: nameValue(view.nickname) });
  }
  if (view.serverAvatar) {
    fields.push({
      name: 'Server avatar',
      value: avatarValue(view.serverAvatar.before, view.serverAvatar.after),
    });
  }
  if (view.roles) {
    fields.push({ name: 'Roles', value: rolesValue(view.roles) });
  }
  if (view.timeout) {
    fields.push({
      name: 'Timeout',
      value: timeoutValue(view.timeout, view.timeoutActor, view.timeoutReason),
    });
  }
  if (view.boost) {
    fields.push({ name: 'Boost', value: view.boost.state === 'started' ? 'Started' : 'Ended' });
  }
  if (view.screening) {
    fields.push({ name: 'Screening', value: 'Completed' });
  }

  return new EmbedBuilder()
    .setTitle('Member updated')
    .setColor(0x9b59b6)
    .setDescription(`<@${view.userId}> (${escapeName(view.username)})`)
    .setFields(fields.map((field) => ({ ...field, value: truncate(field.value, MAX_FIELD) })))
    .setThumbnail(view.avatarUrl)
    .setFooter({ text: view.guildName })
    .setTimestamp(view.occurredAt);
}

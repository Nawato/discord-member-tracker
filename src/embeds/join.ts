import { EmbedBuilder } from 'discord.js';
import { escapeName, timestamp } from '../lib/format.js';
import type { InviteInfo } from '../lib/invites.js';

export type JoinView = {
  userId: string;
  username: string;
  avatarUrl: string;
  accountCreatedAt: Date;
  joinedAt: Date;
  memberCount: number;
  guildName: string;
  invite?: InviteInfo | null;
};

function inviteValue(invite: InviteInfo): string {
  if (!invite.inviterId) {
    return invite.code;
  }

  const mention = `<@${invite.inviterId}>`;
  if (!invite.inviterName) {
    return `${invite.code} by ${mention}`;
  }

  return `${invite.code} by ${mention} (${escapeName(invite.inviterName)})`;
}

export function buildJoin(view: JoinView): EmbedBuilder {
  const created = `${timestamp(view.accountCreatedAt, 'R')} (${timestamp(view.accountCreatedAt, 'F')})`;
  const fields = [
    { name: 'Account created', value: created },
    { name: 'Members', value: view.memberCount.toLocaleString('en-US') },
    { name: 'Joined', value: timestamp(view.joinedAt, 'F') },
  ];

  if (view.invite !== undefined) {
    fields.push({
      name: 'Invite',
      value: view.invite === null ? 'Unknown' : inviteValue(view.invite),
    });
  }

  return new EmbedBuilder()
    .setTitle('Member joined')
    .setColor(0x57f287)
    .setDescription(`<@${view.userId}> (${escapeName(view.username)})`)
    .setFields(fields)
    .setThumbnail(view.avatarUrl)
    .setFooter({ text: view.guildName })
    .setTimestamp(view.joinedAt);
}

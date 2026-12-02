import { EmbedBuilder } from 'discord.js';
import { duration, escapeName, roleList, timestamp } from '../lib/format.js';

export type LeaveView = {
  userId: string;
  username: string;
  avatarUrl: string;
  accountCreatedAt: Date;
  joinedAt: Date | null;
  leftAt: Date;
  memberCount: number;
  guildName: string;
  roles: readonly string[] | null;
};

export function buildLeave(view: LeaveView): EmbedBuilder {
  const created = `${timestamp(view.accountCreatedAt, 'R')} (${timestamp(view.accountCreatedAt, 'F')})`;
  const fields = [
    { name: 'Account created', value: created },
    { name: 'Members', value: view.memberCount.toLocaleString('en-US') },
    ...(view.joinedAt
      ? [
          { name: 'Joined', value: timestamp(view.joinedAt, 'F') },
          { name: 'Time in server', value: duration(view.joinedAt, view.leftAt) },
        ]
      : []),
    { name: 'Roles', value: view.roles === null ? 'Unknown' : roleList(view.roles) },
  ];

  return new EmbedBuilder()
    .setTitle('Member left')
    .setColor(0x95a5a6)
    .setDescription(`<@${view.userId}> (${escapeName(view.username)})`)
    .setFields(fields)
    .setThumbnail(view.avatarUrl)
    .setFooter({ text: view.guildName })
    .setTimestamp(view.leftAt);
}

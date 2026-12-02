import { EmbedBuilder } from 'discord.js';
import { escapeName, timestamp } from '../lib/format.js';

export type JoinView = {
  userId: string;
  username: string;
  avatarUrl: string;
  accountCreatedAt: Date;
  joinedAt: Date;
  memberCount: number;
  guildName: string;
};

export function buildJoin(view: JoinView): EmbedBuilder {
  const created = `${timestamp(view.accountCreatedAt, 'R')} (${timestamp(view.accountCreatedAt, 'F')})`;

  return new EmbedBuilder()
    .setTitle('Member joined')
    .setColor(0x57f287)
    .setDescription(`<@${view.userId}> (${escapeName(view.username)})`)
    .setFields(
      { name: 'Account created', value: created },
      { name: 'Members', value: view.memberCount.toLocaleString('en-US') },
      { name: 'Joined', value: timestamp(view.joinedAt, 'F') },
    )
    .setThumbnail(view.avatarUrl)
    .setFooter({ text: view.guildName })
    .setTimestamp(view.joinedAt);
}

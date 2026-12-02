import {
  type ChatInputCommandInteraction,
  EmbedBuilder,
  type Guild,
  type GuildMember,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type User,
} from 'discord.js';
import type { MemberEvent } from '../db/repositories/events.js';
import type { MemberSnapshot } from '../db/repositories/members.js';
import { duration, escapeName, roleList, timestamp, truncate } from '../lib/format.js';
import type { CommandDeps } from './index.js';

const pageSize = 10;
const maxField = 1024;
const maxDescription = 4096;
const maxName = 64;
const maxValue = 160;

const builder = new SlashCommandBuilder()
  .setName('member')
  .setDescription('View or erase stored member data and event history.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

builder.addSubcommand((subcommand) =>
  subcommand
    .setName('info')
    .setDescription('Show stored data for one member.')
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to inspect.').setRequired(true),
    ),
);
builder.addSubcommand((subcommand) =>
  subcommand
    .setName('history')
    .setDescription('Show recent events for one member.')
    .addUserOption((option) =>
      option.setName('user').setDescription('Member to inspect.').setRequired(true),
    )
    .addIntegerOption((option) =>
      option.setName('page').setDescription('Page number.').setMinValue(1),
    ),
);
builder.addSubcommand((subcommand) =>
  subcommand
    .setName('forget')
    .setDescription(
      "Erase stored data and anonymize moderator references in other members' history.",
    )
    .addUserOption((option) =>
      option.setName('user').setDescription('Member whose data to erase.').setRequired(true),
    ),
);

export const data: SlashCommandBuilder = builder;

function toDate(value: string | null | undefined): Date | null {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function nameSuffix(
  username: string | null | undefined,
  displayName: string | null | undefined,
): string {
  const names = [username, displayName]
    .filter((name): name is string => typeof name === 'string' && name.length > 0)
    .map((name) => escapeName(truncate(name, maxName)));
  const unique = [...new Set(names)];
  return unique.length > 0 ? ` (${unique.join(' / ')})` : '';
}

async function fetchMember(guild: Guild, userId: string): Promise<GuildMember | null> {
  const cached = guild.members.cache.get(userId);
  if (cached) {
    return cached;
  }

  try {
    return await guild.members.fetch(userId);
  } catch {
    return null;
  }
}

type InfoField = { name: string; value: string; inline?: boolean };

function buildInfo(
  guild: Guild,
  user: User,
  stored: MemberSnapshot | undefined,
  member: GuildMember | null,
  eventCount: number,
  now: Date,
): EmbedBuilder {
  const joined = member?.joinedAt ?? toDate(stored?.joinedAt);
  const left = member ? null : toDate(stored?.leftAt);
  const lastSeen = member ? null : toDate(stored?.lastSeenAt);
  const created = member?.user.createdAt ?? user.createdAt;
  const timeout = member?.communicationDisabledUntil ?? null;
  const username = member?.user.username ?? stored?.username ?? user.username;
  const displayName = member
    ? member.displayName
    : (stored?.displayName ?? stored?.globalName ?? user.displayName);
  const bot = member ? member.user.bot : (stored?.isBot ?? user.bot);
  const avatar = member?.displayAvatarURL({ extension: 'png', size: 128 }) ?? stored?.avatarUrl;
  const roles = member
    ? roleList(
        [...member.roles.cache.values()]
          .filter((role) => role.id !== guild.id)
          .map((role) => role.name),
      )
    : 'Unknown';
  const timeoutValue =
    member === null
      ? 'Unknown'
      : timeout && timeout.getTime() > now.getTime()
        ? `Until ${timestamp(timeout, 'F')}`
        : 'None';

  const fields: InfoField[] = [
    { name: 'Joined', value: joined ? timestamp(joined, 'F') : 'Unknown', inline: true },
    {
      name: 'Left',
      value: left ? timestamp(left, 'F') : member ? 'Not left' : 'Unknown',
      inline: true,
    },
    {
      name: 'Tenure',
      value: joined ? duration(joined, member ? now : (left ?? now)) : 'Unknown',
      inline: true,
    },
    {
      name: 'Account created',
      value: `${timestamp(created, 'R')} (${timestamp(created, 'F')})`,
      inline: true,
    },
    { name: 'Roles', value: roles },
    { name: 'Timeout', value: timeoutValue, inline: true },
    { name: 'Bot', value: bot ? 'Yes' : 'No', inline: true },
    { name: 'Events', value: eventCount.toLocaleString('en-US'), inline: true },
  ];

  if (lastSeen) {
    fields.splice(2, 0, {
      name: 'Last seen',
      value: timestamp(lastSeen, 'F'),
      inline: true,
    });
  }

  const embed = new EmbedBuilder()
    .setTitle('Member info')
    .setColor(0x5865f2)
    .setDescription(`<@${user.id}>${nameSuffix(username, displayName)}`)
    .setFields(fields.map((field) => ({ ...field, value: truncate(field.value, maxField) })))
    .setFooter({ text: guild.name });

  return avatar ? embed.setThumbnail(avatar) : embed;
}

function stringItems(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => escapeName(truncate(item, 64)));
}

function summarize(event: MemberEvent): string {
  const parts: string[] = [];

  if (event.actorId) {
    parts.push(`by <@${escapeName(event.actorId)}>`);
  }

  if (typeof event.details.reason === 'string' && event.details.reason.trim().length > 0) {
    parts.push(`Reason: ${escapeName(truncate(event.details.reason, maxValue))}`);
  }

  if (
    typeof event.details.timeoutReason === 'string' &&
    event.details.timeoutReason.trim().length > 0
  ) {
    parts.push(`Timeout reason: ${escapeName(truncate(event.details.timeoutReason, maxValue))}`);
  }

  const categories = stringItems(event.details.categories);
  if (categories.length > 0) {
    parts.push(truncate(categories.join(', '), 200));
  }

  const labels = stringItems(event.details.labels);
  if (labels.length > 0) {
    parts.push(truncate(labels.join(', '), 200));
  }

  if (event.details.avatar === true) {
    parts.push('avatar');
  }

  const roles = event.details.roles;
  if (typeof roles === 'number' && Number.isFinite(roles) && roles >= 0) {
    const count = Math.trunc(roles);
    parts.push(`${count} ${count === 1 ? 'role' : 'roles'}`);
  }

  return parts.join(' — ');
}

function buildHistory(
  userId: string,
  rows: readonly MemberEvent[],
  page: number,
  pages: number,
): EmbedBuilder {
  const lines = rows.map((event) => {
    const occurred = toDate(event.occurredAt);
    const when = occurred ? timestamp(occurred, 'f') : escapeName(event.occurredAt);
    const summary = summarize(event);
    return `• ${when} — ${escapeName(event.type)}${summary ? ` — ${summary}` : ''}`;
  });

  return new EmbedBuilder()
    .setTitle('Member history')
    .setColor(0x5865f2)
    .setDescription(truncate([`<@${userId}>`, ...lines].join('\n'), maxDescription))
    .setFooter({ text: `Page ${page}/${pages}` });
}

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

async function showInfo(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  deps: CommandDeps,
): Promise<void> {
  const user = interaction.options.getUser('user', true);
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const member = await fetchMember(guild, user.id);
  const stored = deps.members.get(guild.id, user.id);

  if (!member && !stored) {
    await interaction.editReply('No data.');
    return;
  }

  const eventCount = deps.events.count(guild.id, user.id);
  await interaction.editReply({
    embeds: [buildInfo(guild, user, stored, member, eventCount, new Date())],
  });
}

async function showHistory(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  deps: CommandDeps,
): Promise<void> {
  const user = interaction.options.getUser('user', true);
  const total = deps.events.count(guild.id, user.id);

  if (total === 0) {
    await reply(interaction, 'No history.');
    return;
  }

  const pages = Math.max(1, Math.ceil(total / pageSize));
  const requested = interaction.options.getInteger('page') ?? 1;
  const page = Math.min(Math.max(1, requested), pages);
  const rows = deps.events.list(guild.id, user.id, pageSize, (page - 1) * pageSize);

  await interaction.reply({
    embeds: [buildHistory(user.id, rows, page, pages)],
    flags: MessageFlags.Ephemeral,
  });
}

async function forget(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  deps: CommandDeps,
): Promise<void> {
  const user = interaction.options.getUser('user', true);
  deps.events.purgeUser(guild.id, user.id);
  deps.events.scrubActor(guild.id, user.id);
  deps.members.delete(guild.id, user.id);
  await reply(interaction, 'Member data erased.');
}

export async function run(
  interaction: ChatInputCommandInteraction,
  deps: CommandDeps,
): Promise<void> {
  const guild = interaction.guild;
  if (!guild) {
    await reply(interaction, 'This command can only be used in a server.');
    return;
  }

  switch (interaction.options.getSubcommand()) {
    case 'info':
      await showInfo(interaction, guild, deps);
      break;
    case 'history':
      await showHistory(interaction, guild, deps);
      break;
    case 'forget':
      await forget(interaction, guild, deps);
      break;
  }
}

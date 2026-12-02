import {
  ChannelType,
  type ChatInputCommandInteraction,
  EmbedBuilder,
  type Guild,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import type { CommandDeps } from './index.js';

const builder = new SlashCommandBuilder()
  .setName('logchannel')
  .setDescription('Manage the member log channel.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

builder.addSubcommand((subcommand) =>
  subcommand
    .setName('set')
    .setDescription('Set the channel where member events are logged.')
    .addChannelOption((option) =>
      option
        .setName('channel')
        .setDescription('Text or announcement channel for logs.')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(true),
    ),
);
builder.addSubcommand((subcommand) =>
  subcommand.setName('disable').setDescription('Stop logging to the configured channel.'),
);
builder.addSubcommand((subcommand) =>
  subcommand.setName('test').setDescription('Send a test message to the log channel.'),
);

export const data: SlashCommandBuilder = builder;

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

async function setChannel(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  deps: CommandDeps,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const selected = interaction.options.getChannel('channel', true);
  const result = await deps.checkChannel(guild, selected.id);
  if (!result.ok) {
    await interaction.editReply(`Cannot use <#${selected.id}>: ${result.reason}`);
    return;
  }

  const channel = 'permissionsFor' in selected ? selected : await guild.channels.fetch(selected.id);
  const everyone = channel?.permissionsFor(guild.roles.everyone);
  const isPublic = everyone?.has(PermissionFlagsBits.ViewChannel) ?? true;
  const canViewAudit = guild.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog) ?? false;
  const canManageGuild =
    guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuild) ?? false;
  deps.settings.setChannel(guild.id, selected.id);

  const warnings: string[] = [];
  if (isPublic) {
    warnings.push(
      'Warning: @everyone can view this channel (or its permissions could not be read); member data will be visible.',
    );
  }
  if (!canViewAudit) {
    warnings.push(
      'Warning: the bot lacks View Audit Log; kick/ban/unban/timeout attribution will be limited until the permission is granted.',
    );
  }
  if (!canManageGuild) {
    warnings.push(
      'Warning: the bot lacks Manage Guild; invite tracking will be disabled until the permission is granted.',
    );
  }

  const suffix = warnings.length > 0 ? ` ${warnings.join(' ')}` : '';
  await interaction.editReply(`Log channel set to <#${selected.id}>.${suffix}`);
}

async function disableChannel(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  deps: CommandDeps,
): Promise<void> {
  deps.settings.setChannel(guild.id, null);
  await reply(interaction, 'Log channel disabled.');
}

async function sendTest(
  interaction: ChatInputCommandInteraction,
  guild: Guild,
  deps: CommandDeps,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channelId = deps.settings.get(guild.id).logChannelId;
  if (!channelId) {
    await interaction.editReply('No log channel configured. Use /logchannel set first.');
    return;
  }

  const embed = new EmbedBuilder()
    .setTitle('Log channel test')
    .setDescription(`This is a test message for <#${channelId}>.`)
    .setColor(0x57f287)
    .setTimestamp();

  try {
    await deps.send(guild, channelId, embed);
  } catch (error) {
    deps.logger.error({ err: error, guildId: guild.id, channelId }, 'Log channel test failed');
    await interaction.editReply('Test failed; check the bot logs.');
    return;
  }

  await interaction.editReply(`Test message sent to <#${channelId}>.`);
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
    case 'set':
      await setChannel(interaction, guild, deps);
      break;
    case 'disable':
      await disableChannel(interaction, guild, deps);
      break;
    case 'test':
      await sendTest(interaction, guild, deps);
      break;
  }
}

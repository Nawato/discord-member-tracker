import {
  type ChatInputCommandInteraction,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';
import { type Category, categories, type GuildSettings } from '../db/repositories/settings.js';
import type { CommandDeps } from './index.js';

const categoryFields = {
  joins: 'logJoins',
  leaves: 'logLeaves',
  profile: 'logProfile',
  roles: 'logRoles',
  moderation: 'logModeration',
  invites: 'logInvites',
  boosts: 'logBoosts',
} as const satisfies Record<Category, keyof GuildSettings>;

const categoryLabels = {
  joins: 'Joins',
  leaves: 'Leaves',
  profile: 'Profile',
  roles: 'Roles',
  moderation: 'Moderation',
  invites: 'Invites',
  boosts: 'Boosts',
} as const satisfies Record<Category, string>;

const builder = new SlashCommandBuilder()
  .setName('settings')
  .setDescription('View and change member log settings.')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

builder.addSubcommand((subcommand) =>
  subcommand.setName('view').setDescription('Show the current log settings.'),
);
builder.addSubcommand((subcommand) =>
  subcommand
    .setName('toggle')
    .setDescription('Enable or disable logging for one category.')
    .addStringOption((option) =>
      option
        .setName('category')
        .setDescription('Category to change.')
        .setRequired(true)
        .addChoices(
          categories.map((category) => ({
            name: categoryLabels[category],
            value: category,
          })),
        ),
    )
    .addBooleanOption((option) =>
      option.setName('enabled').setDescription('Whether to log this category.').setRequired(true),
    ),
);
builder.addSubcommand((subcommand) =>
  subcommand
    .setName('bots')
    .setDescription('Enable or disable logging bot activity.')
    .addBooleanOption((option) =>
      option.setName('enabled').setDescription('Whether to log bots.').setRequired(true),
    ),
);
builder.addSubcommand((subcommand) =>
  subcommand
    .setName('enabled')
    .setDescription('Turn all member logging on or off.')
    .addBooleanOption((option) =>
      option.setName('enabled').setDescription('Whether logging is enabled.').setRequired(true),
    ),
);
builder.addSubcommand((subcommand) =>
  subcommand
    .setName('retention')
    .setDescription('Set how long to keep member snapshots and events.')
    .addIntegerOption((option) =>
      option
        .setName('days')
        .setDescription('Days to keep member data; 0 keeps it forever.')
        .setMinValue(0)
        .setMaxValue(365)
        .setRequired(true),
    ),
);

export const data: SlashCommandBuilder = builder;

function label(value: boolean): string {
  return value ? 'Enabled' : 'Disabled';
}

function retentionLabel(days: number): string {
  return days <= 0 ? 'Keep forever' : `${days} days`;
}

function buildView(settings: GuildSettings): EmbedBuilder {
  return new EmbedBuilder()
    .setTitle('Log settings')
    .setColor(0x5865f2)
    .addFields(
      {
        name: 'Log channel',
        value: settings.logChannelId ? `<#${settings.logChannelId}>` : 'Not set',
        inline: true,
      },
      { name: 'Enabled', value: label(settings.enabled), inline: true },
      { name: 'Bots', value: label(settings.logBots), inline: true },
      { name: 'Retention', value: retentionLabel(settings.retentionDays), inline: true },
      ...categories.map((category) => ({
        name: categoryLabels[category],
        value: label(settings[categoryFields[category]]),
        inline: true,
      })),
    );
}

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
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
    case 'view': {
      const settings = deps.settings.get(guild.id);
      await interaction.reply({
        embeds: [buildView(settings)],
        flags: MessageFlags.Ephemeral,
      });
      break;
    }
    case 'toggle': {
      const value = interaction.options.getString('category', true);
      const category = categories.find((entry) => entry === value);
      if (!category) {
        await reply(interaction, 'Unknown category.');
        break;
      }

      const enabled = interaction.options.getBoolean('enabled', true);
      deps.settings.setCategory(guild.id, category, enabled);
      await reply(
        interaction,
        `${categoryLabels[category]} logging ${enabled ? 'enabled' : 'disabled'}.`,
      );
      break;
    }
    case 'bots': {
      const enabled = interaction.options.getBoolean('enabled', true);
      deps.settings.setBots(guild.id, enabled);
      await reply(interaction, `Bot logging ${enabled ? 'enabled' : 'disabled'}.`);
      break;
    }
    case 'enabled': {
      const enabled = interaction.options.getBoolean('enabled', true);
      deps.settings.setEnabled(guild.id, enabled);
      await reply(interaction, `Logging ${enabled ? 'enabled' : 'disabled'}.`);
      break;
    }
    case 'retention': {
      const days = interaction.options.getInteger('days', true);
      deps.settings.setRetention(guild.id, days);
      await reply(
        interaction,
        days === 0
          ? 'Retention set to keep member data forever.'
          : `Retention set to ${days} days.`,
      );
      break;
    }
  }
}

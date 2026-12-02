import {
  type ChatInputCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
  type SlashCommandBuilder,
} from 'discord.js';
import type { EventRepo } from '../db/repositories/events.js';
import type { MemberRepo } from '../db/repositories/members.js';
import type { SettingsRepo } from '../db/repositories/settings.js';
import type { checkChannel, sendLog } from '../lib/logChannel.js';
import type { Logger } from '../lib/logger.js';
import { data as logChannelData, run as runLogChannel } from './logChannel.js';
import { data as memberData, run as runMember } from './member.js';
import { run as runSettings, data as settingsData } from './settings.js';

export type CommandDeps = {
  settings: SettingsRepo;
  members: MemberRepo;
  events: EventRepo;
  logger: Logger;
  checkChannel: typeof checkChannel;
  send: typeof sendLog;
};

export type Command = {
  data: SlashCommandBuilder;
  run: (interaction: ChatInputCommandInteraction, deps: CommandDeps) => Promise<void>;
};

export const commands: readonly Command[] = [
  { data: logChannelData, run: runLogChannel },
  { data: settingsData, run: runSettings },
  { data: memberData, run: runMember },
];

export async function runCommand(
  interaction: ChatInputCommandInteraction,
  deps: CommandDeps,
): Promise<void> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    await interaction.reply({
      content: 'You need Manage Guild to use this command.',
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const command = commands.find((entry) => entry.data.name === interaction.commandName);
  if (!command) {
    throw new Error(`Unknown command: ${interaction.commandName}`);
  }

  await command.run(interaction, deps);
}

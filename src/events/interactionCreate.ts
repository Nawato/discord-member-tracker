import { type Interaction, MessageFlags } from 'discord.js';
import { type CommandDeps, runCommand } from '../commands/index.js';

export async function handleInteraction(
  interaction: Interaction,
  deps: CommandDeps,
): Promise<void> {
  if (!interaction.isChatInputCommand()) {
    return;
  }

  try {
    await runCommand(interaction, deps);
  } catch (error) {
    deps.logger.error(
      { err: error, command: interaction.commandName, guildId: interaction.guildId },
      'Command failed',
    );

    if (interaction.replied) {
      return;
    }

    try {
      if (interaction.deferred) {
        await interaction.editReply('Command failed.');
      } else {
        await interaction.reply({ content: 'Command failed.', flags: MessageFlags.Ephemeral });
      }
    } catch (replyError) {
      deps.logger.error(
        {
          err: replyError,
          command: interaction.commandName,
          guildId: interaction.guildId,
        },
        'Failed to report command failure',
      );
    }
  }
}

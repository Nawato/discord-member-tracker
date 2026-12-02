import 'dotenv/config';

import { REST, Routes } from 'discord.js';
import { commands } from '../commands/index.js';
import { loadConfig } from '../config.js';

const config = loadConfig();
const body = commands.map((command) => command.data.toJSON());
const rest = new REST().setToken(config.discordToken);

if (config.devGuildId) {
  await rest.put(Routes.applicationGuildCommands(config.discordClientId, config.devGuildId), {
    body,
  });
  await rest.put(Routes.applicationCommands(config.discordClientId), { body: [] });
} else {
  await rest.put(Routes.applicationCommands(config.discordClientId), { body });
}

const destination = config.devGuildId
  ? `to guild ${config.devGuildId}; cleared global commands`
  : 'globally';
console.log(`Registered ${body.length} commands ${destination}.`);

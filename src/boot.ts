import type { DatabaseSync } from 'node:sqlite';
import { type Client, Events } from 'discord.js';
import { createClient } from './client.js';
import { loadConfig } from './config.js';
import { openDb } from './db/database.js';
import { migrate } from './db/migrations.js';
import { registerEvents } from './events/index.js';
import { createLogger, type Logger } from './lib/logger.js';

export type BootDeps = {
  loadConfig: typeof loadConfig;
  createLogger: typeof createLogger;
  openDb: typeof openDb;
  migrate: typeof migrate;
  createClient: typeof createClient;
  registerEvents: typeof registerEvents;
};

export type Bot = {
  client: Client;
  db: DatabaseSync;
  logger: Logger;
  shutdown: (signal: NodeJS.Signals) => Promise<void>;
};

type CloseFailure = {
  resource: 'client' | 'database';
  error: unknown;
};

async function closeResources(
  client: Client | undefined,
  db: DatabaseSync | undefined,
): Promise<CloseFailure[]> {
  const failures: CloseFailure[] = [];

  if (client) {
    try {
      await client.destroy();
    } catch (error) {
      failures.push({ resource: 'client', error });
    }
  }

  if (db) {
    try {
      db.close();
    } catch (error) {
      failures.push({ resource: 'database', error });
    }
  }

  return failures;
}

function logFailures(failures: CloseFailure[], logger: Logger): void {
  for (const failure of failures) {
    logger.error({ err: failure.error, resource: failure.resource }, 'Cleanup failed');
  }
}

function createShutdown(client: Client, db: DatabaseSync, logger: Logger): Bot['shutdown'] {
  let pending: Promise<void> | undefined;

  return (signal) => {
    if (pending) {
      return pending;
    }

    logger.info({ signal }, 'Shutting down');
    pending = (async () => {
      const failures = await closeResources(client, db);
      logFailures(failures, logger);

      if (failures.length > 0) {
        throw new AggregateError(
          failures.map((failure) => failure.error),
          'Shutdown failed',
        );
      }
    })();

    return pending;
  };
}

export async function startBot(overrides: Partial<BootDeps> = {}): Promise<Bot> {
  const deps = {
    loadConfig,
    createLogger,
    openDb,
    migrate,
    createClient,
    registerEvents,
    ...overrides,
  };

  let logger: Logger | undefined;
  let db: DatabaseSync | undefined;
  let client: Client | undefined;

  try {
    const config = deps.loadConfig();
    const bootLogger = deps.createLogger(config);
    logger = bootLogger;

    const openedDb = deps.openDb(config.databasePath);
    db = openedDb;
    const version = deps.migrate(openedDb);
    bootLogger.info({ version }, 'Database schema ready');

    const bootClient = deps.createClient();
    client = bootClient;

    bootClient.on(Events.Error, (error) => {
      bootLogger.error({ err: error }, 'Client error');
    });
    bootClient.on(Events.Warn, (message) => {
      bootLogger.warn({ message }, 'Client warning');
    });
    bootClient.once(Events.ClientReady, (ready) => {
      bootLogger.info(
        {
          username: ready.user.username,
          userId: ready.user.id,
          guildCount: ready.guilds.cache.size,
        },
        'Client ready',
      );
    });

    deps.registerEvents(bootClient, openedDb, bootLogger, config.seedMemberLimit);

    await bootClient.login(config.discordToken);

    return {
      client: bootClient,
      db: openedDb,
      logger: bootLogger,
      shutdown: createShutdown(bootClient, openedDb, bootLogger),
    };
  } catch (error) {
    if (logger) {
      logger.fatal({ err: error }, 'Startup failed');
    } else {
      console.error('Startup failed:', error instanceof Error ? error.message : error);
    }

    const failures = await closeResources(client, db);
    if (logger) {
      logFailures(failures, logger);
    }

    throw error;
  }
}

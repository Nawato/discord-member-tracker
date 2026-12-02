import 'dotenv/config';

import { startBot } from './boot.js';

process.umask(0o077);

function exitSoon(): void {
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 1_000).unref();
}

const startupTimeout = setTimeout(() => {
  console.error('Startup timed out');
  process.exit(1);
}, 30_000);

try {
  const bot = await startBot();
  clearTimeout(startupTimeout);

  const shutdown = (signal: NodeJS.Signals): void => {
    const timeout = setTimeout(() => {
      bot.logger.error('Shutdown timed out');
      process.exit(1);
    }, 10_000);

    void bot
      .shutdown(signal)
      .catch((error) => {
        bot.logger.error({ err: error }, 'Shutdown failed');
        exitSoon();
      })
      .finally(() => {
        clearTimeout(timeout);
      });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
} catch {
  clearTimeout(startupTimeout);
  exitSoon();
}

import { describe, expect, it, vi } from 'vitest';
import { type BootDeps, startBot } from '../src/boot.js';
import type { Config } from '../src/config.js';

const config: Config = {
  discordToken: 'test-token',
  discordClientId: '123456789012345678',
  devGuildId: undefined,
  databasePath: ':memory:',
  logLevel: 'info',
  nodeEnv: 'test',
  seedMemberLimit: 5000,
};

type MockDeps = {
  [Key in keyof BootDeps]: ReturnType<typeof vi.fn>;
};

function fakeLogger() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  };
}

function fakeClient() {
  return {
    on: vi.fn(),
    once: vi.fn(),
    login: vi.fn(),
    destroy: vi.fn().mockResolvedValue(undefined),
  };
}

function fakeDb() {
  return {
    close: vi.fn(),
  };
}

function makeDeps(overrides: Partial<MockDeps> = {}): BootDeps {
  return {
    loadConfig: vi.fn(() => config),
    createLogger: vi.fn(() => fakeLogger()),
    openDb: vi.fn(() => fakeDb()),
    migrate: vi.fn(() => 1),
    createClient: vi.fn(() => fakeClient()),
    registerEvents: vi.fn(),
    ...overrides,
  } as unknown as BootDeps;
}

describe('boot', () => {
  it('should clean up on migration failure', async () => {
    const failure = new Error('Migration failed');
    const logger = fakeLogger();
    const db = fakeDb();

    const deps = makeDeps({
      createLogger: vi.fn(() => logger),
      openDb: vi.fn(() => db),
      migrate: vi.fn(() => {
        throw failure;
      }),
    });

    await expect(startBot(deps)).rejects.toBe(failure);

    expect(db.close).toHaveBeenCalledOnce();
    expect(logger.fatal).toHaveBeenCalledOnce();
  });

  it('should register events on startup', async () => {
    const logger = fakeLogger();
    const db = fakeDb();
    const client = fakeClient();
    const registerEvents = vi.fn();

    await startBot(
      makeDeps({
        createLogger: vi.fn(() => logger),
        openDb: vi.fn(() => db),
        createClient: vi.fn(() => client),
        registerEvents,
      }),
    );

    expect(registerEvents).toHaveBeenCalledOnce();
    expect(registerEvents).toHaveBeenCalledWith(client, db, logger, config.seedMemberLimit);
    expect(registerEvents).toHaveBeenCalledBefore(client.login);
  });

  it('should clean up on registration failure', async () => {
    const failure = new Error('Registration failed');
    const logger = fakeLogger();
    const db = fakeDb();
    const client = fakeClient();

    const deps = makeDeps({
      createLogger: vi.fn(() => logger),
      openDb: vi.fn(() => db),
      createClient: vi.fn(() => client),
      registerEvents: vi.fn(() => {
        throw failure;
      }),
    });

    await expect(startBot(deps)).rejects.toBe(failure);

    expect(client.destroy).toHaveBeenCalledOnce();
    expect(db.close).toHaveBeenCalledOnce();
    expect(logger.fatal).toHaveBeenCalledOnce();
  });

  it('should clean up on login failure', async () => {
    const failure = new Error('Login failed');
    const logger = fakeLogger();
    const db = fakeDb();
    const client = fakeClient();
    client.login.mockRejectedValue(failure);

    const deps = makeDeps({
      createLogger: vi.fn(() => logger),
      openDb: vi.fn(() => db),
      createClient: vi.fn(() => client),
    });

    await expect(startBot(deps)).rejects.toBe(failure);

    expect(client.destroy).toHaveBeenCalledOnce();
    expect(db.close).toHaveBeenCalledOnce();
    expect(logger.fatal).toHaveBeenCalledOnce();
  });

  it('should shut down once', async () => {
    const logger = fakeLogger();
    const db = fakeDb();
    const client = fakeClient();

    const bot = await startBot(
      makeDeps({
        createLogger: vi.fn(() => logger),
        openDb: vi.fn(() => db),
        createClient: vi.fn(() => client),
      }),
    );
    logger.info.mockClear();

    const first = bot.shutdown('SIGINT');
    const second = bot.shutdown('SIGTERM');

    expect(second).toBe(first);
    await Promise.all([first, second]);

    expect(client.destroy).toHaveBeenCalledOnce();
    expect(db.close).toHaveBeenCalledOnce();
    expect(logger.info).toHaveBeenCalledOnce();
  });

  it('should survive failed startup cleanup', async () => {
    const loginError = new Error('Login failed');
    const destroyError = new Error('Destroy failed');
    const closeError = new Error('Close failed');
    const logger = fakeLogger();
    const db = fakeDb();
    const client = fakeClient();

    client.login.mockRejectedValue(loginError);
    client.destroy.mockRejectedValue(destroyError);
    db.close.mockImplementation(() => {
      throw closeError;
    });

    const deps = makeDeps({
      createLogger: vi.fn(() => logger),
      openDb: vi.fn(() => db),
      createClient: vi.fn(() => client),
    });

    await expect(startBot(deps)).rejects.toBe(loginError);

    expect(logger.fatal).toHaveBeenCalledOnce();
    expect(logger.error).toHaveBeenCalledTimes(2);
  });

  it('should reject failed shutdown', async () => {
    const logger = fakeLogger();
    const db = fakeDb();
    const client = fakeClient();
    const destroyError = new Error('Destroy failed');
    const closeError = new Error('Close failed');

    client.destroy.mockRejectedValue(destroyError);
    db.close.mockImplementation(() => {
      throw closeError;
    });

    const bot = await startBot(
      makeDeps({
        createLogger: vi.fn(() => logger),
        openDb: vi.fn(() => db),
        createClient: vi.fn(() => client),
      }),
    );

    const failure = await bot.shutdown('SIGINT').catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([destroyError, closeError]);
    expect(logger.error).toHaveBeenCalledTimes(2);
  });
});

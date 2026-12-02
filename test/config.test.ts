import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const validEnv = {
  DISCORD_TOKEN: 'test-token',
  DISCORD_CLIENT_ID: '123456789012345678',
} satisfies NodeJS.ProcessEnv;

function configError(env: NodeJS.ProcessEnv): string {
  try {
    loadConfig(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  throw new Error('Expected config to fail');
}

describe('config', () => {
  it('should load defaults', () => {
    const config = loadConfig(validEnv);

    expect(config).toEqual({
      discordToken: 'test-token',
      discordClientId: '123456789012345678',
      devGuildId: undefined,
      databasePath: './data/tracker.db',
      logLevel: 'info',
      nodeEnv: 'development',
      seedMemberLimit: 5000,
    });
  });

  it('should load full', () => {
    const config = loadConfig({
      ...validEnv,
      DEV_GUILD_ID: '987654321098765432',
      DATABASE_PATH: './var/tracker.db',
      LOG_LEVEL: 'debug',
      NODE_ENV: 'production',
      SEED_MEMBER_LIMIT: '250',
    });

    expect(config).toEqual({
      discordToken: 'test-token',
      discordClientId: '123456789012345678',
      devGuildId: '987654321098765432',
      databasePath: './var/tracker.db',
      logLevel: 'debug',
      nodeEnv: 'production',
      seedMemberLimit: 250,
    });
  });

  it('should treat empty dev guild id as unset', () => {
    const config = loadConfig({ ...validEnv, DEV_GUILD_ID: '' });

    expect(config.devGuildId).toBeUndefined();
  });

  it('should apply defaults for empty values', () => {
    const config = loadConfig({
      ...validEnv,
      DEV_GUILD_ID: '',
      DATABASE_PATH: '',
      LOG_LEVEL: '',
      NODE_ENV: '',
      SEED_MEMBER_LIMIT: '',
    });

    expect(config).toEqual({
      discordToken: 'test-token',
      discordClientId: '123456789012345678',
      devGuildId: undefined,
      databasePath: './data/tracker.db',
      logLevel: 'info',
      nodeEnv: 'development',
      seedMemberLimit: 5000,
    });
  });

  it('should apply defaults for whitespace-only values', () => {
    const config = loadConfig({
      ...validEnv,
      DEV_GUILD_ID: '   ',
      DATABASE_PATH: '   ',
      LOG_LEVEL: '   ',
      NODE_ENV: '   ',
      SEED_MEMBER_LIMIT: '   ',
    });

    expect(config).toEqual({
      discordToken: 'test-token',
      discordClientId: '123456789012345678',
      devGuildId: undefined,
      databasePath: './data/tracker.db',
      logLevel: 'info',
      nodeEnv: 'development',
      seedMemberLimit: 5000,
    });
  });

  it('should reject missing token', () => {
    expect(configError({ DISCORD_CLIENT_ID: validEnv.DISCORD_CLIENT_ID })).toBe(
      'DISCORD_TOKEN: Required.',
    );
  });

  it('should reject empty token', () => {
    expect(configError({ ...validEnv, DISCORD_TOKEN: '' })).toBe('DISCORD_TOKEN: Required.');
  });

  it('should reject whitespace-only token', () => {
    expect(configError({ ...validEnv, DISCORD_TOKEN: '   ' })).toBe('DISCORD_TOKEN: Required.');
  });

  it('should reject invalid client id', () => {
    expect(configError({ ...validEnv, DISCORD_CLIENT_ID: 'not-a-snowflake' })).toBe(
      'DISCORD_CLIENT_ID: Invalid snowflake.',
    );
  });

  it('should reject empty client id', () => {
    expect(configError({ ...validEnv, DISCORD_CLIENT_ID: '' })).toBe(
      'DISCORD_CLIENT_ID: Invalid snowflake.',
    );
  });

  it('should reject whitespace-only client id', () => {
    expect(configError({ ...validEnv, DISCORD_CLIENT_ID: '   ' })).toBe(
      'DISCORD_CLIENT_ID: Invalid snowflake.',
    );
  });

  it('should reject invalid log level', () => {
    expect(configError({ ...validEnv, LOG_LEVEL: 'verbose' })).toBe(
      'LOG_LEVEL: Invalid log level.',
    );
  });

  it('should reject invalid seed limit', () => {
    expect(configError({ ...validEnv, SEED_MEMBER_LIMIT: 'many' })).toBe(
      'SEED_MEMBER_LIMIT: Expected a number.',
    );
  });

  it('should list each issue on its own line', () => {
    const message = configError({
      ...validEnv,
      DISCORD_CLIENT_ID: 'not-a-snowflake',
      LOG_LEVEL: 'verbose',
    });

    expect(message.split('\n')).toHaveLength(2);
  });

  it('should keep the token out of errors', () => {
    const token = 'secret-token-value';
    const message = configError({
      ...validEnv,
      DISCORD_TOKEN: token,
      DISCORD_CLIENT_ID: 'not-a-snowflake',
    });

    expect(message).not.toContain(token);
  });
});

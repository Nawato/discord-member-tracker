import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { createLogger, loggerOptions } from '../src/lib/logger.js';

function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    discordToken: 'test-token',
    discordClientId: '123456789012345678',
    databasePath: './data/tracker.db',
    logLevel: 'info',
    nodeEnv: 'test',
    seedMemberLimit: 5000,
    ...overrides,
  };
}

function captureStream() {
  let output = '';

  const stream = new Writable({
    write(chunk, _encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });

  const lines = () =>
    output
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);

  return { stream, lines };
}

describe('logger', () => {
  it('should use configured level', () => {
    const { stream, lines } = captureStream();
    const logger = createLogger(testConfig({ logLevel: 'warn' }), stream);

    try {
      logger.info('hidden');
      logger.warn('shown');
    } finally {
      stream.end();
    }

    const [line] = lines();
    expect(line).toMatchObject({ level: 40, msg: 'shown' });
  });

  it('should serialize error without raw fields', () => {
    const { stream, lines } = captureStream();
    const logger = createLogger(testConfig(), stream);
    const error = Object.assign(new Error('boom'), {
      code: 'E_TEST',
      requestBody: 'secret request body',
      rawError: { secret: true },
    });

    try {
      logger.error({ err: error }, 'failed');
    } finally {
      stream.end();
    }

    const [line] = lines();
    expect(line?.err).toEqual({
      type: 'Error',
      message: 'boom',
      stack: expect.any(String),
      code: 'E_TEST',
    });
    expect(line?.err).not.toHaveProperty('requestBody');
    expect(line?.err).not.toHaveProperty('rawError');
  });

  it('should write json to destination', () => {
    const { stream, lines } = captureStream();
    const logger = createLogger(testConfig({ nodeEnv: 'production' }), stream);

    try {
      logger.info('plain');
    } finally {
      stream.end();
    }

    const [line] = lines();
    expect(line).toMatchObject({ level: 30, msg: 'plain' });
  });

  it('should use pretty transport in development', () => {
    expect(loggerOptions(testConfig({ nodeEnv: 'development' })).transport).toEqual({
      target: 'pino-pretty',
    });
  });

  it('should omit transport in production', () => {
    expect(loggerOptions(testConfig({ nodeEnv: 'production' }))).not.toHaveProperty('transport');
  });
});

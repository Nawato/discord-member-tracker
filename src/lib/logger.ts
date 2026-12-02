import pino, { type DestinationStream, type LoggerOptions } from 'pino';
import type { Config } from '../config.js';

type ErrorFields = {
  type?: string;
  message?: string;
  stack?: string;
  code?: string | number;
};

function serializeError(value: unknown): ErrorFields {
  if (typeof value !== 'object' || value === null) {
    return {};
  }

  const error = value as Record<string, unknown>;
  const fields: ErrorFields = {};
  const type = typeof error.type === 'string' ? error.type : error.name;

  if (typeof type === 'string') {
    fields.type = type;
  }
  if (typeof error.message === 'string') {
    fields.message = error.message;
  }
  if (typeof error.stack === 'string') {
    fields.stack = error.stack;
  }
  if (typeof error.code === 'string' || typeof error.code === 'number') {
    fields.code = error.code;
  }

  return fields;
}

export function loggerOptions(config: Config): LoggerOptions {
  const options: LoggerOptions = {
    level: config.logLevel,
    serializers: { err: serializeError },
  };

  if (config.nodeEnv === 'development') {
    options.transport = { target: 'pino-pretty' };
  }

  return options;
}

export function createLogger(config: Config, destination?: DestinationStream) {
  const options = loggerOptions(config);

  if (destination) {
    return pino({ ...options, transport: undefined }, destination);
  }

  return pino(options);
}

export type Logger = ReturnType<typeof createLogger>;

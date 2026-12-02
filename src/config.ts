import { z } from 'zod';

const logLevels = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
const nodeEnvs = ['development', 'test', 'production'] as const;

const snowflake = z
  .string({ error: 'Required.' })
  .trim()
  .regex(/^\d{17,20}$/, 'Invalid snowflake.');

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const configSchema = z.object({
  DISCORD_TOKEN: z.string({ error: 'Required.' }).trim().min(1, 'Required.'),
  DISCORD_CLIENT_ID: snowflake,
  DEV_GUILD_ID: z.preprocess(emptyToUndefined, snowflake.optional()),
  DATABASE_PATH: z.preprocess(
    emptyToUndefined,
    z.string({ error: 'Required.' }).min(1, 'Required.').default('./data/tracker.db'),
  ),
  LOG_LEVEL: z.preprocess(
    emptyToUndefined,
    z.enum(logLevels, { error: 'Invalid log level.' }).default('info'),
  ),
  NODE_ENV: z.preprocess(
    emptyToUndefined,
    z.enum(nodeEnvs, { error: 'Invalid environment.' }).default('development'),
  ),
  SEED_MEMBER_LIMIT: z.preprocess(
    emptyToUndefined,
    z.coerce
      .number({ error: 'Expected a number.' })
      .int('Expected an integer.')
      .min(0, 'Must be at least 0.')
      .max(100_000, 'Must be at most 100000.')
      .default(5000),
  ),
});

export type Config = {
  discordToken: string;
  discordClientId: string;
  devGuildId?: string;
  databasePath: string;
  logLevel: (typeof logLevels)[number];
  nodeEnv: (typeof nodeEnvs)[number];
  seedMemberLimit: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = configSchema.safeParse(env);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const path = issue.path.map(String).join('.') || 'config';
        return `${path}: ${issue.message}`;
      })
      .join('\n');

    throw new Error(details);
  }

  return {
    discordToken: result.data.DISCORD_TOKEN,
    discordClientId: result.data.DISCORD_CLIENT_ID,
    devGuildId: result.data.DEV_GUILD_ID,
    databasePath: result.data.DATABASE_PATH,
    logLevel: result.data.LOG_LEVEL,
    nodeEnv: result.data.NODE_ENV,
    seedMemberLimit: result.data.SEED_MEMBER_LIMIT,
  };
}

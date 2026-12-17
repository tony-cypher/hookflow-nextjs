import { z } from 'zod';

const variables = {
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  /** Password of the API's own database login, which the migrations create. Not used locally. */
  API_DATABASE_PASSWORD: z.string().min(16).optional(),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  // Local only by default. Containers set 0.0.0.0.
  API_HOST: z.string().min(1).default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent']).default('info'),
  /** Set when a reverse proxy is in front, so rate limits see visitors instead of the proxy. */
  BEHIND_PROXY: z.stringbool().default(false),
  /** Public address of the web app. Used for email links and to reject other origins. */
  WEB_URL: z.url({ protocol: /^https?$/ }),
  /** Signs session cookies. */
  AUTH_SECRET: z.string().min(32),
  /** Public address that providers send webhooks to. */
  INGEST_URL: z.url({ protocol: /^https?$/ }),
  /** Encrypts signing secrets and webhook bodies. Losing it means losing both. */
  ENCRYPTION_KEY: z
    .string()
    .regex(/^[A-Za-z0-9+/]{43}=$/)
    .transform((key) => Buffer.from(key, 'base64')),
  /**
   * Lets deliveries reach private addresses such as localhost. Only for development: in production
   * it would let customers send requests into HookFlow's own network.
   */
  ALLOW_PRIVATE_DESTINATIONS: z.stringbool().default(false),
  /** Older events are deleted, with their deliveries. */
  EVENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SMTP_URL: z.url({ protocol: /^smtps?$/ }),
  EMAIL_FROM: z.string().min(3),
};

type Variables = typeof variables;
export type Config = { [K in keyof Variables]: z.infer<Variables[K]> };

/**
 * Validates the variables a process needs, at startup. The error names the bad ones but never
 * their values.
 */
export function loadConfig<K extends keyof Config>(
  names: readonly K[],
  env: NodeJS.ProcessEnv = process.env,
): Pick<Config, K> {
  const results = names.map((name) => [name, variables[name].safeParse(env[name])] as const);
  const invalid = results.filter(([, result]) => !result.success).map(([name]) => name);
  if (invalid.length > 0) {
    throw new Error(`Missing or invalid environment variables: ${invalid.join(', ')}`);
  }
  const config = Object.fromEntries(results.map(([name, result]) => [name, result.data])) as Pick<
    Config,
    K
  >;
  if (env.NODE_ENV === 'production') refuseUnsafe(config);
  return config;
}

/** The values from .env.example are public, so nobody may use them in production. */
const EXAMPLE_AUTH_SECRET = 'local-development-only-change-me-in-production';
const EXAMPLE_ENCRYPTION_KEY = 'local-development-only-key-00001';

function refuseUnsafe(config: Partial<Config>) {
  const unsafe = [
    config.AUTH_SECRET === EXAMPLE_AUTH_SECRET && 'AUTH_SECRET',
    config.ENCRYPTION_KEY?.toString() === EXAMPLE_ENCRYPTION_KEY && 'ENCRYPTION_KEY',
    config.ALLOW_PRIVATE_DESTINATIONS && 'ALLOW_PRIVATE_DESTINATIONS',
    config.WEB_URL?.startsWith('http:') && 'WEB_URL',
    config.INGEST_URL?.startsWith('http:') && 'INGEST_URL',
  ].filter((name) => typeof name === 'string');
  if (unsafe.length > 0) throw new Error(`Not safe in production: ${unsafe.join(', ')}`);
}

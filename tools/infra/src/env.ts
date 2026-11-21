// Configuration of the infra commands, and the only module here that reads the process
// environment (engineering standards §4.2). Precedence: the shell, then the repository's `.env`
// file, then the defaults below, which work on any machine whose ports are free.
// The credentials are for the local containers only; every port is bound to 127.0.0.1.
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import {
  type EnvSource,
  envHex,
  envList,
  envPort,
  envSecret,
  envUrl,
  validateEnv,
} from '@sb/config/env';
import { z } from 'zod';

// Credentials end up in psql variables and in connection URLs, so they stay URL-safe.
function credential(minLength = 12): z.ZodType<string, string> {
  return envSecret({ minLength }).pipe(
    z
      .string()
      .regex(/^[A-Za-z0-9._~-]+$/, { error: 'may contain only letters, digits and . _ ~ -' }),
  );
}

const PORT_VARIABLES = [
  'SB_POSTGRES_PORT',
  'SB_VALKEY_PORT',
  'SB_MEILISEARCH_PORT',
  'SB_STORAGE_PORT',
  'SB_STORAGE_CONSOLE_PORT',
  'SB_IMGPROXY_PORT',
  'SB_MAILPIT_SMTP_PORT',
  'SB_MAILPIT_UI_PORT',
  'SB_TELEMETRY_UI_PORT',
  'SB_TELEMETRY_OTLP_PORT',
  'SB_TELEMETRY_METRICS_PORT',
] as const;

export const infraEnvSchema = z
  .object({
    SB_POSTGRES_PORT: envPort().default(5432),
    SB_POSTGRES_DB: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,62}$/, { error: 'must be a lowercase SQL identifier' })
      .default('storebuilder'),
    SB_POSTGRES_PASSWORD: credential().default('postgres-local-only'),
    SB_MIGRATOR_PASSWORD: credential().default('sb-migrator-local-only'),
    SB_RUNTIME_PASSWORD: credential().default('sb-runtime-local-only'),
    SB_SYSTEM_PASSWORD: credential().default('sb-system-local-only'),
    SB_VALKEY_PORT: envPort().default(6379),
    SB_MEILISEARCH_PORT: envPort().default(7700),
    // Meilisearch refuses a master key shorter than 16 bytes.
    SB_MEILISEARCH_MASTER_KEY: credential(16).default('meilisearch-master-key-local-only'),
    SB_STORAGE_PORT: envPort().default(9000),
    SB_STORAGE_CONSOLE_PORT: envPort().default(9001),
    SB_STORAGE_ACCESS_KEY: credential().default('storebuilder-local'),
    SB_STORAGE_SECRET_KEY: credential().default('storebuilder-local-secret'),
    SB_STORAGE_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, { error: 'must be a valid S3 bucket name' })
      .default('storebuilder-media'),
    // Origins whose pages upload straight to the bucket with pre-signed URLs (system architecture §12).
    SB_STORAGE_CORS_ORIGINS: envList(envUrl({ protocols: ['http', 'https'] })).default([
      'http://localhost:5173',
    ]),
    SB_IMGPROXY_PORT: envPort().default(8080),
    SB_IMGPROXY_KEY: envHex({ minBytes: 32 }).default('0123456789abcdef'.repeat(4)),
    SB_IMGPROXY_SALT: envHex({ minBytes: 32 }).default('fedcba9876543210'.repeat(4)),
    SB_MAILPIT_SMTP_PORT: envPort().default(1025),
    SB_MAILPIT_UI_PORT: envPort().default(8025),
    // The optional telemetry profile (P0.7.5): a collector and trace viewer, started with the rest.
    SB_TELEMETRY: z
      .enum(['true', 'false'], { error: 'must be true or false' })
      .default('false')
      .transform((value) => value === 'true'),
    SB_TELEMETRY_UI_PORT: envPort().default(16686),
    SB_TELEMETRY_OTLP_PORT: envPort().default(4318),
    SB_TELEMETRY_METRICS_PORT: envPort().default(8889),
  })
  .superRefine((config, ctx) => {
    const owners = new Map<number, string>();
    for (const variable of PORT_VARIABLES) {
      const port = config[variable];
      const owner = owners.get(port);
      if (owner === undefined) owners.set(port, variable);
      else {
        ctx.addIssue({
          code: 'custom',
          path: [variable],
          message: `uses port ${port}, which ${owner} already uses`,
        });
      }
    }
  });

export type InfraEnv = Readonly<z.output<typeof infraEnvSchema>>;

/** The variables of a dotenv file, or none when the file does not exist. */
export function readEnvFile(path: string): EnvSource {
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
}

/** The validated configuration: the shell over the `.env` file over the defaults. */
export function readInfraEnv(envFile: string): InfraEnv {
  return validateEnv(infraEnvSchema, { ...readEnvFile(envFile), ...process.env });
}

/** Every setting as the string Docker Compose interpolates into compose.yaml. */
export function toComposeVariables(config: InfraEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(config).map(([name, value]: [string, unknown]) => [
      name,
      Array.isArray(value) ? value.join(',') : String(value),
    ]),
  );
}

/**
 * The environment of a `docker compose` process: the caller's, plus every setting, plus the
 * profiles to run, so that every command (up, down, logs, status) covers the optional services.
 */
export function composeEnvironment(config: InfraEnv): Record<string, string | undefined> {
  return {
    ...process.env,
    ...toComposeVariables(config),
    COMPOSE_PROFILES: config.SB_TELEMETRY ? 'telemetry' : '',
  };
}

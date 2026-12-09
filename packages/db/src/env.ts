// Configuration of the `pnpm db:*` commands, and the only module here that reads the process
// environment (engineering standards §4.2). In CI and the pre-deploy job, MIGRATOR_DATABASE_URL
// and SYSTEM_DATABASE_URL are set. Locally they default to the services of `pnpm infra:up`,
// built from the same SB_* settings (shell, then the repository's .env, then their defaults).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import { type EnvSource, envPort, envUrl, validateEnv } from '@sb/config/env';
import { z } from 'zod';

const ROOT_ENV_FILE = join(import.meta.dirname, '..', '..', '..', '.env');

const postgresUrl = (): z.ZodType<string, string> =>
  envUrl({ protocols: ['postgres', 'postgresql'] });

const dbCommandEnvSchema = z.object({
  MIGRATOR_DATABASE_URL: postgresUrl().optional(),
  SYSTEM_DATABASE_URL: postgresUrl().optional(),
  SB_POSTGRES_PORT: envPort().default(5432),
  SB_POSTGRES_DB: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,62}$/, { error: 'must be a lowercase SQL identifier' })
    .default('storebuilder'),
  SB_MIGRATOR_PASSWORD: z.string().min(1).default('sb-migrator-local-only'),
  SB_SYSTEM_PASSWORD: z.string().min(1).default('sb-system-local-only'),
  /** The API's STORES_DOMAIN, for the demo stores' addresses; the local default is the same. */
  STORES_DOMAIN: z
    .string()
    .regex(
      /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/,
      { error: 'must be a lowercase domain name' },
    )
    .default('stores.localhost'),
});

export interface DbCommandUrls {
  /** `sb_migrator`, for `db:migrate`. */
  readonly migrator: string;
  /** `sb_system`, for `db:seed`. */
  readonly system: string;
  /** Where the demo stores are served, `<handle>.<storesDomain>`. */
  readonly storesDomain: string;
}

export interface LoadDbCommandUrlsOptions {
  /** Defaults to the repository's .env; ignored when it does not exist. */
  readonly envFile?: string;
  /** Defaults to the process environment. */
  readonly source?: EnvSource;
}

/** @throws {EnvValidationError} listing every invalid variable. */
export function loadDbCommandUrls(options: LoadDbCommandUrlsOptions = {}): DbCommandUrls {
  const file = options.envFile ?? ROOT_ENV_FILE;
  const env = validateEnv(dbCommandEnvSchema, {
    ...(existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}),
    ...(options.source ?? process.env),
  });
  const local = (user: string, password: string): string =>
    `postgres://${user}:${encodeURIComponent(password)}@127.0.0.1:${String(env.SB_POSTGRES_PORT)}/${env.SB_POSTGRES_DB}`;
  return {
    migrator: env.MIGRATOR_DATABASE_URL ?? local('sb_migrator', env.SB_MIGRATOR_PASSWORD),
    system: env.SYSTEM_DATABASE_URL ?? local('sb_system', env.SB_SYSTEM_PASSWORD),
    storesDomain: env.STORES_DOMAIN,
  };
}

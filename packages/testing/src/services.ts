// PostgreSQL and Valkey for integration tests (testing strategy §2, §7): fresh containers per
// test run, on free ports, so tests depend neither on `pnpm infra:up` nor on each other's runs.
// PostgreSQL gets the same bootstrap as the local services (roles, schemas, extensions,
// privileges), so tests see the production privilege model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { TestProject } from 'vitest/node';

import { POSTGRES_IMAGE, VALKEY_IMAGE } from './images.ts';

/** Connection URLs of the test database, one per role of data model §1.1. */
export interface TestDatabaseUrls {
  /** The `postgres` superuser: for assertions about the server, never for code under test. */
  readonly superuser: string;
  /** `sb_migrator`: owns the objects and applies migrations. */
  readonly migrator: string;
  /** `sb_runtime`: what the API and the worker use; row-level security applies. */
  readonly runtime: string;
  /** `sb_system`: the system data source; bypasses row-level security. */
  readonly system: string;
}

export interface TestServices {
  readonly database: TestDatabaseUrls;
  readonly valkeyUrl: string;
}

declare module 'vitest' {
  export interface ProvidedContext {
    /** Set by the global setup of `createTestServicesSetup`; read with `inject('testServices')`. */
    testServices: TestServices;
  }
}

const DATABASE = 'storebuilder_test';
const PASSWORDS = {
  postgres: 'postgres-test-only',
  migrator: 'sb-migrator-test-only',
  runtime: 'sb-runtime-test-only',
  system: 'sb-system-test-only',
} as const;

/** The bootstrap of the local services, applied unchanged to the test database. */
const BOOTSTRAP_SQL = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'infra',
  'docker',
  'postgres',
  'bootstrap.sql',
);

async function startPostgres(): Promise<{
  container: StartedTestContainer;
  urls: TestDatabaseUrls;
}> {
  const container = await new GenericContainer(POSTGRES_IMAGE)
    .withEnvironment({ POSTGRES_PASSWORD: PASSWORDS.postgres })
    .withExposedPorts(5432)
    .withTmpFs({ '/var/lib/postgresql': 'rw' })
    .withCopyContentToContainer([
      { content: readFileSync(BOOTSTRAP_SQL, 'utf8'), target: '/tmp/bootstrap.sql' },
    ])
    // The image starts PostgreSQL twice: once to initialize, then for real.
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .start();
  const bootstrap = await container.exec([
    'psql',
    '--username=postgres',
    '--dbname=postgres',
    '--no-psqlrc',
    '--set=ON_ERROR_STOP=1',
    `--set=db_name=${DATABASE}`,
    `--set=migrator_password=${PASSWORDS.migrator}`,
    `--set=runtime_password=${PASSWORDS.runtime}`,
    `--set=system_password=${PASSWORDS.system}`,
    '--file=/tmp/bootstrap.sql',
  ]);
  if (bootstrap.exitCode !== 0) {
    await container.stop();
    throw new Error(`The database bootstrap failed:\n${bootstrap.output}`);
  }
  const address = `${container.getHost()}:${String(container.getMappedPort(5432))}`;
  const url = (user: string, password: string): string =>
    `postgres://${user}:${password}@${address}/${DATABASE}`;
  return {
    container,
    urls: {
      superuser: url('postgres', PASSWORDS.postgres),
      migrator: url('sb_migrator', PASSWORDS.migrator),
      runtime: url('sb_runtime', PASSWORDS.runtime),
      system: url('sb_system', PASSWORDS.system),
    },
  };
}

async function startValkey(): Promise<{ container: StartedTestContainer; url: string }> {
  const container = await new GenericContainer(VALKEY_IMAGE)
    .withExposedPorts(6379)
    .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
    .start();
  return {
    container,
    url: `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
  };
}

/** Starts both services; `stop` removes them and their data. */
export async function startTestServices(): Promise<TestServices & { stop: () => Promise<void> }> {
  const [postgres, valkey] = await Promise.all([startPostgres(), startValkey()]);
  return {
    database: postgres.urls,
    valkeyUrl: valkey.url,
    stop: async () => {
      await Promise.all([postgres.container.stop(), valkey.container.stop()]);
    },
  };
}

/** Plain functions, so a global-setup file can export them destructured. */
export interface TestServicesSetup {
  readonly setup: (project: TestProject) => Promise<void>;
  readonly teardown: () => Promise<void>;
}

/**
 * The global setup of an integration-test run: starts the services once, runs `prepare` once
 * (applying the migrations, for example), and hands the connection URLs to every test file:
 *
 * ```ts
 * // test/global-setup.ts, named in vitest.integration.config.ts
 * export const { setup, teardown } = createTestServicesSetup(async ({ database }) => {
 *   await applyMigrations(database.migrator);
 * });
 * ```
 */
export function createTestServicesSetup(
  prepare: (services: TestServices) => Promise<void> = () => Promise.resolve(),
): TestServicesSetup {
  let stop: (() => Promise<void>) | undefined;
  return {
    setup: async (project) => {
      const services = await startTestServices();
      stop = services.stop;
      await prepare(services);
      project.provide('testServices', {
        database: services.database,
        valkeyUrl: services.valkeyUrl,
      });
    },
    teardown: async () => {
      await stop?.();
    },
  };
}

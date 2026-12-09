// PostgreSQL and Valkey for integration tests (testing strategy §2, §7): fresh containers per
// test run, on free ports, so tests depend neither on `pnpm infra:up` nor on each other's runs.
// PostgreSQL gets the same bootstrap as the local services (roles, schemas, extensions,
// privileges), so tests see the production privilege model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import type { TestProject } from 'vitest/node';

import { POSTGRES_IMAGE, VALKEY_IMAGE } from './images.ts';
import { startMediaServices, type TestMediaServices } from './media.ts';
import { startSearchServices, type TestSearchServices } from './search.ts';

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
  /** Object storage and imgproxy, when the setup asked for them. */
  readonly media?: TestMediaServices;
  /** Meilisearch, when the setup asked for it. */
  readonly search?: TestSearchServices;
}

export interface TestServicesOptions {
  /** Also start object storage and imgproxy (`TestServices.media`). */
  readonly media?: boolean;
  /** Also start Meilisearch (`TestServices.search`). */
  readonly search?: boolean;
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

/** Starts the services; `stop` removes them and their data. */
export async function startTestServices(
  options: TestServicesOptions = {},
): Promise<TestServices & { stop: () => Promise<void> }> {
  const [postgres, valkey, media, search] = await Promise.all([
    startPostgres(),
    startValkey(),
    options.media === true ? startMediaServices() : Promise.resolve(undefined),
    options.search === true ? startSearchServices() : Promise.resolve(undefined),
  ]);
  return {
    database: postgres.urls,
    valkeyUrl: valkey.url,
    ...(media === undefined ? {} : { media }),
    ...(search === undefined ? {} : { search }),
    stop: async () => {
      await Promise.all([
        postgres.container.stop(),
        valkey.container.stop(),
        media?.stop(),
        search?.stop(),
      ]);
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
  options: TestServicesOptions = {},
): TestServicesSetup {
  let stop: (() => Promise<void>) | undefined;
  return {
    setup: async (project) => {
      const services = await startTestServices(options);
      stop = services.stop;
      await prepare(services);
      const { media, search } = services;
      project.provide('testServices', {
        database: services.database,
        valkeyUrl: services.valkeyUrl,
        ...(media === undefined
          ? {}
          : {
              media: {
                storageUrl: media.storageUrl,
                bucket: media.bucket,
                accessKeyId: media.accessKeyId,
                secretAccessKey: media.secretAccessKey,
                imgproxyUrl: media.imgproxyUrl,
                imgproxyKey: media.imgproxyKey,
                imgproxySalt: media.imgproxySalt,
              },
            }),
        ...(search === undefined
          ? {}
          : { search: { url: search.url, masterKey: search.masterKey } }),
      });
    },
    teardown: async () => {
      await stop?.();
    },
  };
}

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EnvValidationError } from '@sb/config/env';
import { afterAll, describe, expect, it } from 'vitest';

import { LOCAL_DEFAULTS, loadApiEnv } from './env.ts';

const directory = mkdtempSync(join(tmpdir(), 'sb-api-env-'));
const missingFile = join(directory, 'missing.env');

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

let files = 0;

function envFile(contents: string): string {
  files += 1;
  const path = join(directory, `${String(files)}.env`);
  writeFileSync(path, contents);
  return path;
}

function issuesOf(run: () => unknown): readonly { variable: string; message: string }[] {
  try {
    run();
  } catch (error) {
    if (error instanceof EnvValidationError) return error.issues;
    throw error;
  }
  throw new Error('expected an EnvValidationError');
}

const production = {
  APP_ENV: 'production',
  HOST: '0.0.0.0',
  PLATFORM_DOMAIN: 'example.com',
  DATABASE_URL: 'postgres://sb_runtime:secret@db.internal:5432/storebuilder',
  VALKEY_URL: 'rediss://cache.internal:6380',
  ADMIN_URL: 'https://admin.example.com',
  SMTP_URL: 'smtps://mailer:secret@smtp.internal:465',
  EMAIL_FROM: 'Example <no-reply@example.com>',
  STORES_DOMAIN: 'example-stores.com',
  STORAGE_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com',
  STORAGE_REGION: 'eu-central-1',
  STORAGE_BUCKET: 'example-media',
  STORAGE_ACCESS_KEY_ID: 'AKIAEXAMPLE',
  STORAGE_SECRET_ACCESS_KEY: 'a-long-enough-secret-key',
  IMGPROXY_URL: 'https://cdn.example-stores.com',
  IMGPROXY_KEY: 'ab'.repeat(32),
  IMGPROXY_SALT: 'cd'.repeat(32),
  MEILISEARCH_URL: 'https://search.internal:7700',
  MEILISEARCH_API_KEY: 'a-long-enough-search-key',
  STOREFRONT_SERVICE_KEYS: `new:${'ab'.repeat(32)},old:${'cd'.repeat(32)}`,
  PREVIEW_TOKEN_KEYS: `only:${'ef'.repeat(32)}`,
  CREDENTIAL_KEYS: `only:${'12'.repeat(32)}`,
};

describe('loadApiEnv', () => {
  it('runs on a development machine without any setting, using the local services', () => {
    const env = loadApiEnv({ envFile: missingFile, source: {} });

    expect(env).toMatchObject({
      APP_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 4000,
      PLATFORM_DOMAIN: 'storebuilder.localhost',
      DATABASE_URL: LOCAL_DEFAULTS.DATABASE_URL,
      SYSTEM_DATABASE_URL: LOCAL_DEFAULTS.SYSTEM_DATABASE_URL,
      DATABASE_POOL_MAX: 10,
      VALKEY_URL: 'redis://127.0.0.1:6379',
      LOG_LEVEL: 'info',
      WORKER_CONCURRENCY: 5,
      SHUTDOWN_DELAY_MS: 0,
      SHUTDOWN_TIMEOUT_MS: 25_000,
      TRUST_PROXY_HOPS: 0,
      STORES_DOMAIN: 'stores.localhost',
      ADMIN_URL: 'http://localhost:5173',
      SMTP_URL: 'smtp://127.0.0.1:1025',
      EMAIL_FROM: 'StoreBuilder <no-reply@storebuilder.localhost>',
      STORAGE_ENDPOINT: 'http://127.0.0.1:9000',
      STORAGE_REGION: 'us-east-1',
      STORAGE_BUCKET: 'storebuilder-media',
      STORAGE_FORCE_PATH_STYLE: true,
      IMGPROXY_URL: 'http://localhost:8080',
      MEILISEARCH_URL: 'http://127.0.0.1:7700',
      MEILISEARCH_API_KEY: LOCAL_DEFAULTS.MEILISEARCH_API_KEY,
      SEARCH_INDEX_PREFIX: 'sb',
    });
    expect(env.STORAGE_PUBLIC_ENDPOINT).toBeUndefined();
    expect(env.RELEASE_COMMIT).toBeUndefined();
    expect(Object.isFrozen(env)).toBe(true);
  });

  it('takes the shell over the .env file over the local defaults', () => {
    const file = envFile(
      'PORT=4100\nLOG_LEVEL=debug\nDATABASE_URL=postgres://a@localhost:15432/x\n',
    );

    const env = loadApiEnv({ envFile: file, source: { PORT: '4200' } });

    expect(env.PORT).toBe(4200);
    expect(env.LOG_LEVEL).toBe('debug');
    expect(env.DATABASE_URL).toBe('postgres://a@localhost:15432/x');
  });

  it('applies overrides over the shell', () => {
    const env = loadApiEnv({
      envFile: missingFile,
      source: { PORT: '4200' },
      overrides: { PORT: '4300' },
    });

    expect(env.PORT).toBe(4300);
  });

  it('treats an empty value as unset, so the next source still applies', () => {
    const file = envFile('PORT=4100\nHOST=\n');

    const env = loadApiEnv({ envFile: file, source: { PORT: '' } });

    expect(env.PORT).toBe(4100);
    expect(env.HOST).toBe('127.0.0.1');
  });

  it('applies no local default in staging and production', () => {
    for (const APP_ENV of ['staging', 'production']) {
      expect(issuesOf(() => loadApiEnv({ envFile: missingFile, source: { APP_ENV } }))).toEqual([
        { variable: 'ADMIN_URL', message: 'is required' },
        { variable: 'CREDENTIAL_KEYS', message: 'is required' },
        { variable: 'DATABASE_URL', message: 'is required' },
        { variable: 'EMAIL_FROM', message: 'is required' },
        { variable: 'HOST', message: 'is required' },
        { variable: 'IMGPROXY_KEY', message: 'is required' },
        { variable: 'IMGPROXY_SALT', message: 'is required' },
        { variable: 'IMGPROXY_URL', message: 'is required' },
        { variable: 'MEILISEARCH_API_KEY', message: 'is required' },
        { variable: 'MEILISEARCH_URL', message: 'is required' },
        { variable: 'PLATFORM_DOMAIN', message: 'is required' },
        { variable: 'PREVIEW_TOKEN_KEYS', message: 'is required' },
        { variable: 'SMTP_URL', message: 'is required' },
        { variable: 'STORAGE_ACCESS_KEY_ID', message: 'is required' },
        { variable: 'STORAGE_BUCKET', message: 'is required' },
        { variable: 'STORAGE_ENDPOINT', message: 'is required' },
        { variable: 'STORAGE_SECRET_ACCESS_KEY', message: 'is required' },
        { variable: 'STOREFRONT_SERVICE_KEYS', message: 'is required' },
        { variable: 'STORES_DOMAIN', message: 'is required' },
        { variable: 'VALKEY_URL', message: 'is required' },
      ]);
    }
  });

  it('gives the system role’s address only where it is set, outside development', () => {
    const api = loadApiEnv({ envFile: missingFile, source: production });
    const worker = loadApiEnv({
      envFile: missingFile,
      source: { ...production, SYSTEM_DATABASE_URL: 'postgres://sb_system:s@db.internal:5432/x' },
    });

    expect(api.SYSTEM_DATABASE_URL).toBeUndefined();
    expect(worker.SYSTEM_DATABASE_URL).toBe('postgres://sb_system:s@db.internal:5432/x');
  });

  it('accepts a complete production configuration', () => {
    const env = loadApiEnv({
      envFile: missingFile,
      source: { ...production, RELEASE_COMMIT: '0a1b2c3d4e5f' },
    });

    expect(env.APP_ENV).toBe('production');
    expect(env.RELEASE_COMMIT).toBe('0a1b2c3d4e5f');
    expect(env.STORAGE_FORCE_PATH_STYLE).toBe(false);
  });

  it('takes a stand-in for the payment sandbox on a developer’s machine alone', () => {
    const stand = {
      ZARINPAL_SANDBOX_URL: 'http://127.0.0.1:4010',
      ZIBAL_TEST_URL: 'http://127.0.0.1:4010',
    };
    expect(loadApiEnv({ envFile: missingFile, source: stand })).toMatchObject(stand);
    for (const APP_ENV of ['staging', 'production']) {
      const source = { ...production, ...stand, APP_ENV };
      expect(issuesOf(() => loadApiEnv({ envFile: missingFile, source }))).toEqual([
        { variable: 'ZARINPAL_SANDBOX_URL', message: 'may be set in development and test only' },
        { variable: 'ZIBAL_TEST_URL', message: 'may be set in development and test only' },
      ]);
    }
  });

  it('lists every invalid value at once, naming variables but never values', () => {
    const issues = issuesOf(() =>
      loadApiEnv({
        envFile: missingFile,
        source: {
          ...production,
          APP_ENV: 'prod',
          PLATFORM_DOMAIN: 'https://example.com',
          DATABASE_URL: 'mysql://secret-host/db',
          DATABASE_POOL_MAX: '0',
          LOG_LEVEL: 'loud',
          RELEASE_COMMIT: 'main',
          ADMIN_URL: 'ftp://admin.example.com',
          SMTP_URL: 'http://smtp.internal',
          TRUST_PROXY_HOPS: '9',
          STOREFRONT_SERVICE_KEYS: 'current:secret-key',
        },
      }),
    );

    expect(issues.map(({ variable }) => variable)).toEqual([
      'ADMIN_URL',
      'APP_ENV',
      'DATABASE_POOL_MAX',
      'DATABASE_URL',
      'LOG_LEVEL',
      'PLATFORM_DOMAIN',
      'RELEASE_COMMIT',
      'SMTP_URL',
      'STOREFRONT_SERVICE_KEYS',
      'TRUST_PROXY_HOPS',
    ]);
    expect(JSON.stringify(issues)).not.toContain('secret-host');
    expect(JSON.stringify(issues)).not.toContain('secret-key');
  });
});

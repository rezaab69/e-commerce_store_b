import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { EnvValidationError } from '@sb/config/env';
import { afterAll, describe, expect, it } from 'vitest';

import { loadDbCommandUrls } from './env.ts';

const directory = mkdtempSync(join(tmpdir(), 'sb-db-env-'));
const missing = join(directory, 'missing.env');

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe('loadDbCommandUrls', () => {
  it('defaults to the local services of pnpm infra:up', () => {
    expect(loadDbCommandUrls({ envFile: missing, source: {} })).toEqual({
      migrator: 'postgres://sb_migrator:sb-migrator-local-only@127.0.0.1:5432/storebuilder',
      system: 'postgres://sb_system:sb-system-local-only@127.0.0.1:5432/storebuilder',
      storesDomain: 'stores.localhost',
    });
  });

  it("follows the local services' settings from the .env file and the shell", () => {
    const file = join(directory, 'moved.env');
    writeFileSync(file, 'SB_POSTGRES_PORT=15432\nSB_MIGRATOR_PASSWORD=p@ss/word\n');

    const urls = loadDbCommandUrls({ envFile: file, source: { SB_POSTGRES_DB: 'other' } });

    expect(urls.migrator).toBe('postgres://sb_migrator:p%40ss%2Fword@127.0.0.1:15432/other');
  });

  it('prefers explicit URLs, as CI and the pre-deploy job set them', () => {
    const urls = loadDbCommandUrls({
      envFile: missing,
      source: {
        MIGRATOR_DATABASE_URL: 'postgres://migrator@db.internal/storebuilder',
        SYSTEM_DATABASE_URL: 'postgresql://system@db.internal/storebuilder',
        STORES_DOMAIN: 'stores.example.test',
      },
    });

    expect(urls).toEqual({
      migrator: 'postgres://migrator@db.internal/storebuilder',
      system: 'postgresql://system@db.internal/storebuilder',
      storesDomain: 'stores.example.test',
    });
  });

  it('refuses an invalid setting', () => {
    expect(() =>
      loadDbCommandUrls({ envFile: missing, source: { MIGRATOR_DATABASE_URL: 'mysql://x/y' } }),
    ).toThrow(EnvValidationError);
    expect(() =>
      loadDbCommandUrls({ envFile: missing, source: { STORES_DOMAIN: 'Stores.Example' } }),
    ).toThrow(EnvValidationError);
  });
});

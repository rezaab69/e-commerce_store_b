import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EnvValidationError, validateEnv } from '@sb/config/env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  composeEnvironment,
  infraEnvSchema,
  readEnvFile,
  readInfraEnv,
  toComposeVariables,
} from './env.ts';

function issuesFor(source: Record<string, string>): { variable: string; message: string }[] {
  try {
    validateEnv(infraEnvSchema, source);
  } catch (error) {
    if (error instanceof EnvValidationError) return [...error.issues];
    throw error;
  }
  return [];
}

describe('infraEnvSchema', () => {
  it('works with no configuration at all', () => {
    const config = validateEnv(infraEnvSchema, {});
    expect(config).toMatchObject({
      SB_POSTGRES_PORT: 5432,
      SB_POSTGRES_DB: 'storebuilder',
      SB_VALKEY_PORT: 6379,
      SB_MEILISEARCH_PORT: 7700,
      SB_STORAGE_PORT: 9000,
      SB_STORAGE_CONSOLE_PORT: 9001,
      SB_STORAGE_BUCKET: 'storebuilder-media',
      SB_STORAGE_CORS_ORIGINS: ['http://localhost:5173'],
      SB_IMGPROXY_PORT: 8080,
      SB_MAILPIT_SMTP_PORT: 1025,
      SB_MAILPIT_UI_PORT: 8025,
    });
  });

  it('accepts overrides', () => {
    const config = validateEnv(infraEnvSchema, {
      SB_POSTGRES_PORT: '15432',
      SB_STORAGE_CORS_ORIGINS: 'http://localhost:5173,http://admin.localhost:5173',
    });
    expect(config.SB_POSTGRES_PORT).toBe(15_432);
    expect(config.SB_STORAGE_CORS_ORIGINS).toEqual([
      'http://localhost:5173',
      'http://admin.localhost:5173',
    ]);
  });

  it('refuses two services on one host port', () => {
    expect(issuesFor({ SB_VALKEY_PORT: '5432', SB_MAILPIT_UI_PORT: '9000' })).toEqual([
      {
        variable: 'SB_MAILPIT_UI_PORT',
        message: 'uses port 9000, which SB_STORAGE_PORT already uses',
      },
      {
        variable: 'SB_VALKEY_PORT',
        message: 'uses port 5432, which SB_POSTGRES_PORT already uses',
      },
    ]);
  });

  it('keeps credentials safe to place in psql variables and connection URLs', () => {
    for (const value of ["it's-quoted-1", 'back\\slash-12', 'with space 123', 'at@sign-12345']) {
      expect(issuesFor({ SB_RUNTIME_PASSWORD: value })).toEqual([
        {
          variable: 'SB_RUNTIME_PASSWORD',
          message: 'may contain only letters, digits and . _ ~ -',
        },
      ]);
    }
    expect(issuesFor({ SB_RUNTIME_PASSWORD: 'short' })).toEqual([
      { variable: 'SB_RUNTIME_PASSWORD', message: 'must be at least 12 characters' },
    ]);
  });

  it('asks for a master key Meilisearch accepts', () => {
    expect(issuesFor({ SB_MEILISEARCH_MASTER_KEY: 'fifteen-chars15' })).toEqual([
      { variable: 'SB_MEILISEARCH_MASTER_KEY', message: 'must be at least 16 characters' },
    ]);
  });

  it('checks the database and bucket names', () => {
    expect(
      issuesFor({ SB_POSTGRES_DB: 'Store-Builder', SB_STORAGE_BUCKET: 'Media_Bucket' }),
    ).toEqual([
      { variable: 'SB_POSTGRES_DB', message: 'must be a lowercase SQL identifier' },
      { variable: 'SB_STORAGE_BUCKET', message: 'must be a valid S3 bucket name' },
    ]);
  });

  it('checks the imgproxy key material', () => {
    expect(issuesFor({ SB_IMGPROXY_KEY: 'abcd' })).toEqual([
      {
        variable: 'SB_IMGPROXY_KEY',
        message: 'must be hexadecimal, at least 32 bytes (64 digits)',
      },
    ]);
  });
});

describe('readEnvFile', () => {
  let dir = '';
  afterEach(() => {
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('parses dotenv syntax', () => {
    dir = mkdtempSync(join(tmpdir(), 'sb-infra-'));
    const file = join(dir, '.env');
    writeFileSync(file, '# local\nSB_POSTGRES_PORT=15432\nSB_STORAGE_BUCKET="media-local"\n');
    expect(readEnvFile(file)).toEqual({
      SB_POSTGRES_PORT: '15432',
      SB_STORAGE_BUCKET: 'media-local',
    });
  });

  it('returns nothing when the file does not exist', () => {
    expect(readEnvFile(join(tmpdir(), 'sb-infra-missing', '.env'))).toEqual({});
  });
});

describe('readInfraEnv', () => {
  let dir = '';
  afterEach(() => {
    vi.unstubAllEnvs();
    if (dir !== '') rmSync(dir, { recursive: true, force: true });
    dir = '';
  });

  it('lets the shell override the .env file, and the file override the defaults', () => {
    dir = mkdtempSync(join(tmpdir(), 'sb-infra-'));
    const file = join(dir, '.env');
    writeFileSync(file, 'SB_POSTGRES_PORT=15432\nSB_VALKEY_PORT=16379\n');
    vi.stubEnv('SB_VALKEY_PORT', '26379');
    const config = readInfraEnv(file);
    expect(config.SB_POSTGRES_PORT).toBe(15_432);
    expect(config.SB_VALKEY_PORT).toBe(26_379);
    expect(config.SB_MEILISEARCH_PORT).toBe(7700);
  });
});

describe('.env.example', () => {
  it('lists every setting, each with its default value', () => {
    const example = readEnvFile(join(import.meta.dirname, '..', '..', '..', '.env.example'));
    expect(Object.keys(example).sort()).toEqual(Object.keys(infraEnvSchema.shape).sort());
    expect(validateEnv(infraEnvSchema, example)).toEqual(validateEnv(infraEnvSchema, {}));
  });
});

describe('toComposeVariables', () => {
  it('renders every value as the string Docker Compose interpolates', () => {
    const variables = toComposeVariables(validateEnv(infraEnvSchema, {}));
    expect(variables.SB_POSTGRES_PORT).toBe('5432');
    expect(variables.SB_STORAGE_CORS_ORIGINS).toBe('http://localhost:5173');
    expect(Object.keys(variables)).toEqual(Object.keys(infraEnvSchema.shape));
    for (const value of Object.values(variables)) expect(typeof value).toBe('string');
  });
});

describe('composeEnvironment', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('keeps the caller environment, which Docker needs, and adds every setting', () => {
    vi.stubEnv('SB_PROBE_FOR_TEST', 'kept');
    const environment = composeEnvironment(validateEnv(infraEnvSchema, {}));
    expect(environment.SB_PROBE_FOR_TEST).toBe('kept');
    expect(environment.SB_STORAGE_BUCKET).toBe('storebuilder-media');
  });

  it('selects the telemetry profile when telemetry is switched on, and no profile otherwise', () => {
    expect(composeEnvironment(validateEnv(infraEnvSchema, {})).COMPOSE_PROFILES).toBe('');
    expect(
      composeEnvironment(validateEnv(infraEnvSchema, { SB_TELEMETRY: 'true' })).COMPOSE_PROFILES,
    ).toBe('telemetry');
  });

  it('refuses a telemetry switch that is neither true nor false', () => {
    expect(issuesFor({ SB_TELEMETRY: 'yes' })).toEqual([
      { variable: 'SB_TELEMETRY', message: 'must be true or false' },
    ]);
  });
});

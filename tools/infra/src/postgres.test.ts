import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { validateEnv } from '@sb/config/env';
import { describe, expect, it } from 'vitest';
import { infraEnvSchema } from './env.ts';
import { PSQL_ARGS, bootstrapPostgres, psqlScript } from './postgres.ts';
import type { Docker, RunResult } from './process.ts';

const config = validateEnv(infraEnvSchema, {});
const repositoryRoot = join(import.meta.dirname, '..', '..', '..');
const sqlFile = join(repositoryRoot, 'infra', 'docker', 'postgres', 'bootstrap.sql');

describe('psqlScript', () => {
  it('sets the psql variables first, then appends the SQL', () => {
    expect(psqlScript(config, 'SELECT 1;')).toBe(
      [
        "\\set db_name 'storebuilder'",
        "\\set migrator_password 'sb-migrator-local-only'",
        "\\set runtime_password 'sb-runtime-local-only'",
        "\\set system_password 'sb-system-local-only'",
        'SELECT 1;',
      ].join('\n'),
    );
  });

  it('sets exactly the variables bootstrap.sql uses', () => {
    const sql = readFileSync(sqlFile, 'utf8');
    const used = new Set([...sql.matchAll(/:['"]([a-z_]+)['"]/g)].map((match) => match[1]));
    const set = new Set(
      [...psqlScript(config, '').matchAll(/^\\set ([a-z_]+) /gm)].map((match) => match[1]),
    );
    expect([...used].sort()).toEqual([...set].sort());
  });
});

describe('bootstrapPostgres', () => {
  function fakeDocker(result: RunResult): { docker: Docker; calls: unknown[][] } {
    const calls: unknown[][] = [];
    const docker: Docker = (args, options) => {
      calls.push([args, options]);
      return Promise.resolve(result);
    };
    return { docker, calls };
  }

  it('pipes the script to psql in the postgres container and returns its summary', async () => {
    const { docker, calls } = fakeDocker({ code: 0, stdout: 'database storebuilder; roles ...\n' });
    await expect(bootstrapPostgres(docker, config, 'SELECT 1;')).resolves.toBe(
      'database storebuilder; roles ...',
    );
    expect(calls).toEqual([[PSQL_ARGS, { input: psqlScript(config, 'SELECT 1;'), capture: true }]]);
    expect(PSQL_ARGS).toEqual([
      'exec',
      '-T',
      'postgres',
      'psql',
      '--no-psqlrc',
      '--quiet',
      '--tuples-only',
      '--no-align',
      '--set=ON_ERROR_STOP=1',
      '--username=postgres',
      '--dbname=postgres',
      '--file=-',
    ]);
  });

  it('fails when psql fails', async () => {
    const { docker } = fakeDocker({ code: 3, stdout: '' });
    await expect(bootstrapPostgres(docker, config, 'SELECT 1;')).rejects.toThrow(
      'psql exited with code 3; its messages are above',
    );
  });
});

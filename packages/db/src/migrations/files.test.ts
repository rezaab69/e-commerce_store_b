import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { InvariantError } from '@sb/core';
import { afterEach, describe, expect, it } from 'vitest';

import {
  MigrationError,
  MIGRATIONS_DIRECTORY,
  parseMigration,
  pendingMigrations,
  readMigrations,
} from './files.ts';

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function migrationsDirectory(
  entries: readonly { idx: number; tag: string }[],
  files: Readonly<Record<string, string>>,
): string {
  const directory = mkdtempSync(join(tmpdir(), 'sb-migrations-'));
  directories.push(directory);
  mkdirSync(join(directory, 'meta'));
  writeFileSync(
    join(directory, 'meta', '_journal.json'),
    JSON.stringify({
      version: '7',
      dialect: 'postgresql',
      entries: entries.map((entry) => ({ ...entry, version: '7', when: 1, breakpoints: true })),
    }),
  );
  for (const [tag, sql] of Object.entries(files)) writeFileSync(join(directory, `${tag}.sql`), sql);
  return directory;
}

describe('parseMigration', () => {
  it('splits the statements and hashes the text', () => {
    const migration = parseMigration('0001_a', "SET LOCAL lock_timeout = '5s';\nselect 1;");

    expect(migration.statements).toEqual(["SET LOCAL lock_timeout = '5s'", 'select 1']);
    expect(migration.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(migration.transactional).toBe(true);
  });

  it('hashes the same text the same way whatever its line endings', () => {
    expect(parseMigration('0001_a', 'select 1;\r\nselect 2;\r\n').hash).toBe(
      parseMigration('0001_a', 'select 1;\nselect 2;\n').hash,
    );
  });

  it('runs a migration outside a transaction when its first line says so', () => {
    expect(parseMigration('0001_a', '\n-- sb:no-transaction\nselect 1;').transactional).toBe(false);
    expect(parseMigration('0001_a', 'select 1;\n-- sb:no-transaction').transactional).toBe(true);
  });
});

describe('pendingMigrations', () => {
  const first = parseMigration('0000_a', 'select 1;');
  const second = parseMigration('0001_b', 'select 2;');

  it('returns the migrations after the applied ones', () => {
    expect(pendingMigrations([first, second], [])).toEqual([first, second]);
    expect(pendingMigrations([first, second], [first])).toEqual([second]);
    expect(pendingMigrations([first, second], [first, second])).toEqual([]);
  });

  it('refuses a migration that changed after it was applied', () => {
    expect(() => pendingMigrations([first], [{ tag: '0000_a', hash: 'other' }])).toThrow(
      /0000_a was changed after it was applied/,
    );
  });

  it('refuses a history that is not the start of the files', () => {
    expect(() => pendingMigrations([second], [first])).toThrow(MigrationError);
    expect(() => pendingMigrations([], [first])).toThrow(/files have none there/);
  });
});

describe('readMigrations', () => {
  it('reads the files in the order of the journal', () => {
    const directory = migrationsDirectory(
      [
        { idx: 0, tag: '0000_first' },
        { idx: 1, tag: '0001_second' },
      ],
      { '0000_first': 'select 1;', '0001_second': 'select 2;' },
    );

    expect(readMigrations(directory).map(({ tag, statements }) => ({ tag, statements }))).toEqual([
      { tag: '0000_first', statements: ['select 1'] },
      { tag: '0001_second', statements: ['select 2'] },
    ]);
  });

  it('refuses a journal whose entries are out of order', () => {
    const directory = migrationsDirectory(
      [
        { idx: 1, tag: '0001_second' },
        { idx: 0, tag: '0000_first' },
      ],
      { '0000_first': 'select 1;', '0001_second': 'select 2;' },
    );

    expect(() => readMigrations(directory)).toThrow(InvariantError);
  });

  it('reads the migrations of this package', () => {
    const tags = readMigrations(MIGRATIONS_DIRECTORY).map(({ tag }) => tag);

    expect(tags[0]).toBe('0000_tenant_foundation');
    expect(tags).toContain('0001_infrastructure_tables');
  });
});

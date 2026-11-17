// Migration files: SQL written by drizzle-kit (`pnpm db:generate`), reviewed and edited by hand,
// listed in order by drizzle-kit's journal. Migrations are forward-only and never edited after
// they are merged (engineering standards §6).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { invariant } from '@sb/core';
import { z } from 'zod';

import { splitStatements } from '../sql/split.ts';

export const MIGRATIONS_DIRECTORY = join(import.meta.dirname, '..', '..', 'migrations');

/**
 * The first line of a migration that must run outside a transaction, which `CREATE INDEX
 * CONCURRENTLY` requires. Its statements then run one by one.
 */
const NO_TRANSACTION_DIRECTIVE = '-- sb:no-transaction';

export interface Migration {
  readonly tag: string;
  /** The file's text, with line endings normalized to LF. */
  readonly sql: string;
  /** SHA-256 of `sql`: an applied migration whose file changed is refused. */
  readonly hash: string;
  readonly transactional: boolean;
  readonly statements: readonly string[];
}

const Journal = z.object({
  dialect: z.literal('postgresql'),
  entries: z.array(
    z.object({
      idx: z.int().min(0),
      tag: z.string().regex(/^\d{4}_[a-z0-9_]+$/),
      when: z.int(),
      breakpoints: z.boolean(),
    }),
  ),
});

export function parseMigration(tag: string, text: string): Migration {
  const sql = text.replaceAll('\r\n', '\n');
  const firstLine = sql.trimStart().split('\n', 1)[0]?.trim();
  return Object.freeze({
    tag,
    sql,
    hash: createHash('sha256').update(sql).digest('hex'),
    transactional: firstLine !== NO_TRANSACTION_DIRECTIVE,
    statements: Object.freeze(splitStatements(sql)),
  });
}

/** The database's migration history does not match the files: nothing is applied. */
export class MigrationError extends Error {
  override name = 'MigrationError';
}

export interface AppliedMigration {
  readonly tag: string;
  readonly hash: string;
}

/**
 * The migrations still to apply. The applied ones must be exactly the first files, unchanged:
 * migrations are only ever appended, never edited after they ran.
 *
 * @throws {MigrationError} when the history and the files disagree.
 */
export function pendingMigrations(
  migrations: readonly Migration[],
  applied: readonly AppliedMigration[],
): Migration[] {
  applied.forEach((row, position) => {
    const migration = migrations[position];
    if (migration?.tag !== row.tag) {
      throw new MigrationError(
        `The database applied ${row.tag} as migration ${String(position + 1)}, but the files have ${migration?.tag ?? 'none'} there: migrations are only ever appended.`,
      );
    }
    if (migration.hash !== row.hash) {
      throw new MigrationError(
        `${row.tag} was changed after it was applied: write a new migration instead.`,
      );
    }
  });
  return migrations.slice(applied.length);
}

/** The migrations of `directory`, in the order of `meta/_journal.json`. */
export function readMigrations(directory: string = MIGRATIONS_DIRECTORY): Migration[] {
  const journal = Journal.parse(
    JSON.parse(readFileSync(join(directory, 'meta', '_journal.json'), 'utf8')),
  );
  return journal.entries.map((entry, position) => {
    invariant(
      entry.idx === position,
      `Journal entry ${String(position)} of ${directory} has idx ${String(entry.idx)}`,
    );
    return parseMigration(entry.tag, readFileSync(join(directory, `${entry.tag}.sql`), 'utf8'));
  });
}

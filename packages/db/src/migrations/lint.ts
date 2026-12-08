// The migration lint (`pnpm db:check`, part of `pnpm lint`). It reads the SQL that will actually
// run and enforces the rules of data model §1.3–1.5, infrastructure §6.3 and system architecture
// §7.6. It understands the SQL drizzle-kit writes and the usual hand-written forms; the database
// check `findTenantTableProblems` verifies the result after the migrations ran.
import { normalizeStatement } from '../sql/split.ts';
import type { Migration } from './files.ts';

export interface LintIssue {
  readonly tag: string;
  readonly rule: string;
  readonly message: string;
}

const IDENT = String.raw`(?:"[^"]+"|[A-Za-z_][A-Za-z0-9_$]*)`;
const NAME = String.raw`${IDENT}(?:\.${IDENT})?`;

const SET_LOCAL_LOCK_TIMEOUT = /^SET LOCAL lock_timeout (?:=|TO) \S/i;
const SET_LOCK_TIMEOUT = /^SET lock_timeout (?:=|TO) \S/i;
const CREATE_SCHEMA = /^CREATE SCHEMA\b/i;
const CREATE_TABLE = new RegExp(`^CREATE (?:UNLOGGED )?TABLE (?:IF NOT EXISTS )?(${NAME})`, 'i');
const ALTER_TABLE = new RegExp(`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?(${NAME}) (.*)$`, 'i');
const CREATE_INDEX = new RegExp(
  `^CREATE (?:UNIQUE )?INDEX (CONCURRENTLY )?(?:IF NOT EXISTS )?(?:${IDENT} )?ON (?:ONLY )?(${NAME})(?: USING \\w+)? ?\\((.*)$`,
  'i',
);
const CREATE_POLICY = new RegExp(`^CREATE POLICY (${IDENT}) ON (${NAME})(.*)$`, 'i');
const DROP_POLICY = new RegExp(`^DROP POLICY (?:IF EXISTS )?(${IDENT}) ON (${NAME})`, 'i');
const FOREIGN_KEY = new RegExp(
  `FOREIGN KEY ?\\(([^)]*)\\) REFERENCES (${NAME}) ?\\(([^)]*)\\)`,
  'gi',
);
const STORE_ID_COLUMN = /(?:\(|,) ?"?store_id"? uuid NOT NULL\b/i;
const UNIQUE_STORE_ID_ID = /UNIQUE ?\( ?"?store_id"? ?, ?"?id"? ?\)/i;
const PARTITION_KEY = /\) PARTITION BY RANGE ?\( ?"?([a-z_][a-z0-9_]*)"? ?\)$/i;

/**
 * A partitioned table cannot have UNIQUE (store_id, id): PostgreSQL requires the partition key in
 * every unique constraint. Its key is (store_id, id, <partition key>) instead (data model §1.5).
 */
function partitionedKey(column: string): RegExp {
  return new RegExp(
    `(?:UNIQUE|PRIMARY KEY) ?\\( ?"?store_id"? ?, ?"?id"? ?, ?"?${column}"? ?\\)`,
    'i',
  );
}
const CURRENT_STORE_ID = /\btenant\.current_store_id\(\)/i;
const WEAKENING =
  /^(?:DISABLE ROW LEVEL SECURITY|NO FORCE ROW LEVEL SECURITY|DROP COLUMN (?:IF EXISTS )?"?store_id"?\b)/i;

const POLICY_NAME = 'store_isolation';

interface TenantTable {
  storeId: boolean;
  unique: boolean;
  enabled: boolean;
  forced: boolean;
  policy: boolean;
}

/** `"tenant"."products"` and `tenant.products` → `tenant.products`; unqualified names are `public`. */
function tableKey(name: string): string {
  const parts = name.split('.').map((part) => part.replace(/^"|"$/g, '').toLowerCase());
  return parts.length === 1 ? `public.${parts.join('')}` : parts.join('.');
}

function columnsOf(list: string): string[] {
  return list.split(',').map((column) => column.trim().replace(/^"|"$/g, '').toLowerCase());
}

/** The first column of an index's column list: the text before its first top-level comma. */
function firstIndexColumn(afterParenthesis: string): string {
  let depth = 0;
  let column = '';
  for (const char of afterParenthesis) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if ((char === ',' && depth === 0) || depth < 0) break;
    column += char;
  }
  return (column.trim().split(' ')[0] ?? '').replace(/^"|"$/g, '').toLowerCase();
}

/** Every issue of one migration, in the order of its statements. */
export function lintMigration(migration: Migration): LintIssue[] {
  const issues: LintIssue[] = [];
  const report = (rule: string, message: string): void => {
    issues.push({ tag: migration.tag, rule, message });
  };
  const statements = migration.statements.map(normalizeStatement);
  const created = new Set<string>();
  const tenantTables = new Map<string, TenantTable>();

  const lockTimeout = migration.transactional ? SET_LOCAL_LOCK_TIMEOUT : SET_LOCK_TIMEOUT;
  if (!lockTimeout.test(statements[0] ?? '')) {
    report(
      'lock-timeout',
      migration.transactional
        ? "The first statement must be SET LOCAL lock_timeout = '5s' (infrastructure §6.3), so a blocked migration fails fast instead of stalling traffic."
        : "The first statement of a migration outside a transaction must be SET lock_timeout = '5s' (infrastructure §6.3).",
    );
  }

  const checkForeignKeys = (from: string, statement: string): void => {
    for (const [, columns = '', target = '', references = ''] of statement.matchAll(FOREIGN_KEY)) {
      const to = tableKey(target);
      if (from.startsWith('platform.') && to.startsWith('tenant.')) {
        report(
          'no-platform-to-tenant-reference',
          `${from} references ${to}: control-plane rows never reference data-plane rows (system architecture §7.6).`,
        );
      }
      const own = columnsOf(columns);
      const their = columnsOf(references);
      if (
        from.startsWith('tenant.') &&
        to.startsWith('tenant.') &&
        (own.length < 2 || own[0] !== 'store_id' || their[0] !== 'store_id')
      ) {
        report(
          'tenant-composite-foreign-key',
          `${from} references ${to} by (${own.join(', ')}): a foreign key between tenant tables is composite and starts with store_id, (store_id, …) → (store_id, id) (data model §1.3).`,
        );
      }
    }
  };

  for (const statement of statements) {
    if (CREATE_SCHEMA.test(statement)) {
      report(
        'no-create-schema',
        'Schemas are created by the database bootstrap, before the first migration (data model §1.1); remove this statement from the generated migration.',
      );
      continue;
    }

    const table = CREATE_TABLE.exec(statement);
    if (table) {
      const key = tableKey(table[1] ?? '');
      created.add(key);
      if (key.startsWith('tenant.')) {
        const partitionColumn = PARTITION_KEY.exec(statement)?.[1];
        tenantTables.set(key, {
          storeId: STORE_ID_COLUMN.test(statement),
          unique:
            partitionColumn === undefined
              ? UNIQUE_STORE_ID_ID.test(statement)
              : partitionedKey(partitionColumn).test(statement),
          enabled: false,
          forced: false,
          policy: false,
        });
      }
      checkForeignKeys(key, statement);
      continue;
    }

    const alter = ALTER_TABLE.exec(statement);
    if (alter) {
      const key = tableKey(alter[1] ?? '');
      const action = alter[2] ?? '';
      const tenant = tenantTables.get(key);
      if (tenant !== undefined) {
        if (/^ENABLE ROW LEVEL SECURITY$/i.test(action)) tenant.enabled = true;
        if (/^FORCE ROW LEVEL SECURITY$/i.test(action)) tenant.forced = true;
        if (UNIQUE_STORE_ID_ID.test(action)) tenant.unique = true;
      }
      if (key.startsWith('tenant.') && WEAKENING.test(action)) {
        report(
          'tenant-isolation-weakened',
          `${key}: "${action}" removes part of the tenant isolation (data model §1.3).`,
        );
      }
      if (
        /^ADD CONSTRAINT \S+ (?:FOREIGN KEY|CHECK)\b/i.test(action) &&
        !created.has(key) &&
        !/\bNOT VALID$/i.test(action)
      ) {
        report(
          'validate-constraints-separately',
          `${key} exists already: add the constraint NOT VALID, then VALIDATE CONSTRAINT in a separate statement, so the table is not locked while it is checked (infrastructure §6.3).`,
        );
      }
      checkForeignKeys(key, statement);
      continue;
    }

    const index = CREATE_INDEX.exec(statement);
    if (index) {
      const concurrently = index[1] !== undefined;
      const key = tableKey(index[2] ?? '');
      if (key.startsWith('tenant.') && firstIndexColumn(index[3] ?? '') !== 'store_id') {
        report(
          'tenant-index-store-id-first',
          `An index of ${key} must start with store_id (data model §1.5).`,
        );
      }
      if (!concurrently && !created.has(key)) {
        report(
          'concurrent-index',
          `${key} exists already: create the index CONCURRENTLY, in a migration marked "-- sb:no-transaction" (infrastructure §6.3).`,
        );
      }
      if (concurrently && migration.transactional) {
        report(
          'concurrent-index-outside-transaction',
          'CREATE INDEX CONCURRENTLY cannot run in a transaction: start the migration with the line "-- sb:no-transaction".',
        );
      }
      continue;
    }

    const policy = CREATE_POLICY.exec(statement);
    if (policy) {
      const key = tableKey(policy[2] ?? '');
      const tenant = tenantTables.get(key);
      const name = tableKey(policy[1] ?? '').replace('public.', '');
      const [using = '', check = ''] = (policy[3] ?? '').split(/\bWITH CHECK\b/i);
      if (
        tenant !== undefined &&
        name === POLICY_NAME &&
        !/\bFOR (?:SELECT|INSERT|UPDATE|DELETE)\b/i.test(using) &&
        /\bUSING\b/i.test(using) &&
        CURRENT_STORE_ID.test(using) &&
        CURRENT_STORE_ID.test(check)
      ) {
        tenant.policy = true;
      }
      continue;
    }

    const dropPolicy = DROP_POLICY.exec(statement);
    if (dropPolicy) {
      const key = tableKey(dropPolicy[2] ?? '');
      if (key.startsWith('tenant.') && tableKey(dropPolicy[1] ?? '') === `public.${POLICY_NAME}`) {
        report(
          'tenant-isolation-weakened',
          `${key}: dropping ${POLICY_NAME} removes the tenant isolation.`,
        );
      }
    }
  }

  for (const [key, table] of tenantTables) {
    if (!table.storeId) {
      report('tenant-store-id', `${key} needs "store_id uuid NOT NULL" (data model §1.3).`);
    }
    if (!table.unique) {
      report(
        'tenant-unique-store-id-id',
        `${key} needs UNIQUE (store_id, id), the target of composite foreign keys, or (store_id, id, <partition key>) when it is partitioned (data model §1.3, §1.5).`,
      );
    }
    if (!table.enabled) {
      report(
        'tenant-rls-enabled',
        `${key} needs ALTER TABLE … ENABLE ROW LEVEL SECURITY (data model §1.3).`,
      );
    }
    if (!table.forced) {
      report(
        'tenant-rls-forced',
        `${key} needs ALTER TABLE … FORCE ROW LEVEL SECURITY; drizzle-kit does not write it, so add it when reviewing the migration (data model §1.3).`,
      );
    }
    if (!table.policy) {
      report(
        'tenant-policy',
        `${key} needs the policy ${POLICY_NAME} for all commands, with USING and WITH CHECK on store_id = (SELECT tenant.current_store_id()) (data model §1.3).`,
      );
    }
  }
  return issues;
}

export function lintMigrations(migrations: readonly Migration[]): LintIssue[] {
  return migrations.flatMap(lintMigration);
}

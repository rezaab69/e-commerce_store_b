// The database's own answer to "is every tenant table isolated?" (testing strategy §5.1: the
// build fails if a tenant table lacks its policy). The migration lint checks the SQL before it
// runs; this checks the schema after it ran, whatever produced it.
import type { ClientBase } from 'pg';

interface TableRow {
  readonly name: string;
  readonly partition: boolean;
  readonly rls: boolean;
  readonly forced: boolean;
  readonly store_id: boolean;
  readonly unique_key: boolean;
  readonly policy: boolean;
}

interface ForeignKeyRow {
  readonly name: string;
  readonly constraint: string;
  readonly problem: string;
}

const TABLES = `
SELECT c.relname AS name, c.relispartition AS partition,
       c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
       EXISTS (SELECT FROM pg_attribute a
                WHERE a.attrelid = c.oid AND a.attname = 'store_id' AND a.attnotnull
                  AND a.atttypid = 'uuid'::regtype AND NOT a.attisdropped) AS store_id,
       EXISTS (SELECT FROM pg_constraint k
                WHERE k.conrelid = c.oid AND k.contype IN ('u', 'p')
                  AND (SELECT array_agg(a.attname::text ORDER BY u.ord)
                         FROM unnest(k.conkey) WITH ORDINALITY AS u(attnum, ord)
                         JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = u.attnum)
                      = ARRAY['store_id', 'id'] || COALESCE(
                          (SELECT array_agg(a.attname::text ORDER BY u.ord)
                             FROM pg_partitioned_table pt
                            CROSS JOIN unnest(pt.partattrs::int2[]) WITH ORDINALITY AS u(attnum, ord)
                             JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = u.attnum
                            WHERE pt.partrelid = c.oid),
                          ARRAY[]::text[])) AS unique_key,
       EXISTS (SELECT FROM pg_policy p
                WHERE p.polrelid = c.oid AND p.polname = 'store_isolation' AND p.polcmd = '*'
                  AND p.polpermissive
                  AND pg_get_expr(p.polqual, c.oid) LIKE '%current_store_id()%'
                  AND pg_get_expr(p.polwithcheck, c.oid) LIKE '%current_store_id()%') AS policy
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'tenant' AND c.relkind IN ('r', 'p')
 ORDER BY c.relname`;

const FOREIGN_KEYS = `
SELECT c.relname AS name, k.conname AS constraint,
       CASE WHEN n.nspname = 'platform' THEN 'platform' ELSE 'tenant' END AS problem
  FROM pg_constraint k
  JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class r ON r.oid = k.confrelid JOIN pg_namespace rn ON rn.oid = r.relnamespace
 WHERE k.contype = 'f' AND rn.nspname = 'tenant'
   AND (n.nspname = 'platform'
        OR (n.nspname = 'tenant'
            AND (array_length(k.conkey, 1) < 2
                 OR (SELECT attname FROM pg_attribute WHERE attrelid = c.oid AND attnum = k.conkey[1]) <> 'store_id'
                 OR (SELECT attname FROM pg_attribute WHERE attrelid = r.oid AND attnum = k.confkey[1]) <> 'store_id')))
 ORDER BY c.relname, k.conname`;

/** Every way a table of the `tenant` schema falls short of data model §1.3, as messages. */
export async function findTenantTableProblems(
  client: Pick<ClientBase, 'query'>,
): Promise<string[]> {
  const problems: string[] = [];
  const tables = await client.query<TableRow>(TABLES);
  for (const table of tables.rows) {
    const name = `tenant.${table.name}`;
    if (!table.store_id) problems.push(`${name} has no store_id uuid NOT NULL`);
    // A partition inherits its parent's key; a partitioned parent's key ends with its partition
    // key, which PostgreSQL requires in every unique constraint (data model §1.5).
    if (!table.partition && !table.unique_key)
      problems.push(`${name} has no UNIQUE (store_id, id)`);
    if (!table.rls) problems.push(`${name} does not enable row-level security`);
    if (!table.forced) problems.push(`${name} does not force row-level security`);
    if (!table.policy) problems.push(`${name} lacks the store_isolation policy`);
  }
  const foreignKeys = await client.query<ForeignKeyRow>(FOREIGN_KEYS);
  for (const key of foreignKeys.rows) {
    problems.push(
      key.problem === 'platform'
        ? `platform.${key.name} references a tenant table (${key.constraint})`
        : `tenant.${key.name} has a foreign key that does not start with store_id (${key.constraint})`,
    );
  }
  return problems;
}

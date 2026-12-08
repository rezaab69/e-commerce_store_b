# @sb/db

The database package ([ADR-004](../../docs/adr/0001-foundational-decisions.md), [data model §1](../../docs/architecture/03-data-model.md#1-conventions)): the Drizzle schema, the SQL migrations with their runner and lint, tenant transactions, the system data source, and the seed framework.

## Commands

| Command | Does |
| --- | --- |
| `pnpm db:generate` | Writes a migration from the schema changes (drizzle-kit). Review and edit it before committing |
| `pnpm db:check` | drizzle-kit's consistency check and the migration lint; part of `pnpm lint` |
| `pnpm db:migrate` | Applies pending migrations as `sb_migrator` |
| `pnpm db:seed` | Runs the seed steps as `sb_system`: the demo organization with two stores and a user for each store role, for local development and end-to-end tests only (accounts and password: [runbook](../../docs/operations/platform-cli.md#demo-data)) |
| `pnpm --filter @sb/db test` · `test:integration` | Unit tests; integration tests against PostgreSQL in Docker |

Locally the commands connect to the services of `pnpm infra:up`, built from the same `SB_*` settings (the repository's `.env`). CI and the pre-deploy job set `MIGRATOR_DATABASE_URL` and `SYSTEM_DATABASE_URL`. The seed names the demo stores' hostnames with `STORES_DOMAIN` (default `stores.localhost`, the API's local default).

## Writing a migration

1. Change the schema in `src/schema/<module>/`. A data-plane table uses `tenantTable(name, columns, extra)`, which adds `id`, `store_id`, `UNIQUE (store_id, id)`, row-level security and the `store_isolation` policy. An append-only table partitioned by month uses `partitionedTenantTable`, keyed `(store_id, id, occurred_at)` (data model §1.3); write `PARTITION BY RANGE ("occurred_at")` into its migration and create its first partitions with `platform.create_monthly_partitions`, which the worker then keeps a year ahead.
2. `pnpm db:generate`, then edit the SQL in `migrations/`:
   - first statement `SET LOCAL lock_timeout = '5s';`
   - remove `CREATE SCHEMA` (the bootstrap owns the schemas);
   - add `ALTER TABLE … FORCE ROW LEVEL SECURITY;` for each tenant table (drizzle-kit cannot write it);
   - grant `sb_runtime` what it needs on new `platform` tables;
   - an index on an existing table goes in its own migration whose first line is `-- sb:no-transaction`, built `CONCURRENTLY`; a constraint on an existing table is added `NOT VALID` and validated separately.
3. `pnpm db:check` until the lint is clean, then `pnpm db:migrate`.

Migrations are never edited after they ran: the runner refuses a changed file. The lint's rules are listed in `src/migrations/lint.ts`; `findTenantTableProblems` checks the same rules against the database itself after migrating.

## Using it

- `createDatabase(options)` is the runtime data source (`sb_runtime`). Tenant queries run in `withStore(db, storeId, fn)`, whose first statement sets `app.store_id` for the transaction; the policies read it through `tenant.current_store_id()` and fail closed without it.
- `@sb/db/system` (`createSystemDatabase`) is the system data source (`sb_system`, bypasses row-level security). Only `apps/api/src/system/`, `tools/` and the database and testing packages may import it; dependency-cruiser enforces it.
- Seed steps (`defineSeed`) are idempotent and get a fixed clock and a seeded random source each, so they create the same ids on every run. Phases add theirs to `seedSteps` in `src/seed/steps.ts`. A step writes what the API would, directly: this package cannot import the API's modules.

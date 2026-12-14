// The database package (ADR-004; data model §1). The system data source is a separate entry,
// `@sb/db/system`, that only designated system code may import.
export {
  type Connection,
  type ConnectionOptions,
  createDatabase,
  type RuntimeDatabase,
  type Schema,
} from './connection.ts';
export {
  type Migration,
  MigrationError,
  MIGRATIONS_DIRECTORY,
  readMigrations,
} from './migrations/files.ts';
export { type LintIssue, lintMigrations } from './migrations/lint.ts';
export { applyMigrations, type MigrationReport } from './migrations/runner.ts';
export * from './schema/index.ts';
export {
  LARGE_CATALOG_SIZE,
  LARGE_STORE_HANDLE,
  largeCatalogLevelsStatement,
  largeCatalogStatements,
} from './seed/large-catalog.ts';
export { defineSeed, SEED_EPOCH, type SeedContext, type SeedStep } from './seed/seed.ts';
export {
  STORE_ISOLATION_POLICY,
  STORE_SETTING,
  type TenantTransaction,
  tenantTable,
  withStore,
} from './tenant.ts';
export { findTenantTableProblems } from './tenant-tables.ts';

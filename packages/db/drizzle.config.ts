import { defineConfig } from 'drizzle-kit';

// `pnpm db:generate` writes a SQL migration from the schema; review and edit it before committing
// (engineering standards §6). `pnpm db:migrate` applies migrations with this package's runner,
// not drizzle-kit's, which runs them all in one transaction.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  casing: 'snake_case',
  schemaFilter: ['platform', 'tenant'],
  strict: true,
  verbose: true,
});

// The Drizzle schema: one folder per module (engineering standards §6). drizzle-kit reads this
// file to generate migrations; the data sources type their queries with it.
export * from './domains/index.ts';
export * from './identity/index.ts';
export * from './infrastructure/index.ts';
export * from './tenancy/index.ts';
export { platformSchema, tenantSchema } from './schemas.ts';

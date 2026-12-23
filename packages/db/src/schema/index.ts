// The Drizzle schema: one folder per module (engineering standards §6). drizzle-kit reads this
// file to generate migrations; the data sources type their queries with it.
export * from './audit/index.ts';
export * from './billing/index.ts';
export * from './bulk/index.ts';
export * from './cart/index.ts';
export * from './catalog/index.ts';
export * from './content/index.ts';
export * from './customers/index.ts';
export * from './discounts/index.ts';
export * from './domains/index.ts';
export * from './identity/index.ts';
export * from './infrastructure/index.ts';
export * from './inventory/index.ts';
export * from './media/index.ts';
export * from './notifications/index.ts';
export * from './orders/after-sale.ts';
export * from './orders/index.ts';
export * from './payments/index.ts';
export * from './platform/index.ts';
export * from './search/index.ts';
export * from './shipping/index.ts';
export * from './storefront/index.ts';
export * from './tax/index.ts';
export * from './tenancy/index.ts';
export * from './themes/index.ts';
export { platformSchema, tenantSchema } from './schemas.ts';

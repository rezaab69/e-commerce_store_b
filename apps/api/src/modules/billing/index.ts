// The public interface of the billing module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { EntitlementsService } from './application/entitlements-service.ts';
export { type NewPlanVersion, PlanCatalog, type PlanRecord } from './application/plan-catalog.ts';
export { BillingSubscriptions } from './application/subscriptions.ts';
export { UsageMeters } from './application/usage.ts';
export { BillingApiModule, BillingModule } from './billing.module.ts';
export { featureNotIncluded, planLimitExceeded } from './application/store-entitlements.ts';

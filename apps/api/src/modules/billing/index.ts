// The public interface of the billing module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { EntitlementsService } from './application/entitlements-service.ts';
export { type NewPlanVersion, PlanCatalog, type PlanRecord } from './application/plan-catalog.ts';
export { SubscriptionBilling } from './application/subscription-billing.ts';
export { StaffBilling } from './application/staff-billing.ts';
export { BillingSubscriptions } from './application/subscriptions.ts';
export {
  type BillingProvider,
  type BillingProviderFailure,
  BillingProviderSlot,
} from './application/billing-ports.ts';
export {
  BillingCycleProcessor,
  BillingPaymentsProcessor,
} from './interface/billing-jobs.processors.ts';
export { UsageMeters } from './application/usage.ts';
export { BillingApiModule, BillingModule, BillingWorkerModule } from './billing.module.ts';
export { planLimitExceeded } from './application/store-entitlements.ts';

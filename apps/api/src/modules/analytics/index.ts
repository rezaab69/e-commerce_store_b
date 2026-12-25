// The public interface of the analytics module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { AnalyticsModule, AnalyticsWorkerModule } from './analytics.module.ts';
export { CONSENT_CLEANUP_SCHEDULE, COUNT_VISITS_SCHEDULE } from './analytics.tokens.ts';
export { ConsentCleanupProcessor } from './interface/consent-cleanup.processor.ts';
export { CountVisitsProcessor } from './interface/count-visits.processor.ts';
export { PurchasesSubscriber } from './interface/purchases.subscriber.ts';

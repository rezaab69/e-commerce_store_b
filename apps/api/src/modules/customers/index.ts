// The public interface of the customers module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { CustomersModule, CustomersWorkerModule } from './customers.module.ts';
export type { IssuedCode } from './application/sign-in.ts';
export { CustomerNames } from './application/names.ts';
export { CustomerSegments } from './application/segments.ts';
export {
  type CustomerExportFilter,
  type CustomerImport,
  CustomerTransfer,
  type ExportedCustomer,
} from './application/customer-transfer.ts';
export { MarketingAudience } from './application/email-preferences.ts';
export { SEGMENT_COUNTS_SCHEDULE } from './customers.tokens.ts';
export { SignInCodes } from './application/sign-in-codes.ts';
export { signInCodeEmailJob } from './infrastructure/customer-jobs.ts';
export {
  SegmentCountsProcessor,
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
} from './interface/customer-jobs.processor.ts';
export type { OrderTotals } from './application/ports.ts';
export { OrderCustomers } from './application/order-customers.ts';
export { ShopperSessions } from './interface/shopper-sessions.ts';
export {
  type DataSubject,
  PersonalData,
  type PersonalDataHolder,
} from './application/personal-data.ts';

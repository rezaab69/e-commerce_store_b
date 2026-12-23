// The public interface of the customers module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { CustomersModule, CustomersWorkerModule } from './customers.module.ts';
export type { IssuedCode } from './application/sign-in.ts';
export { SignInCodes } from './application/sign-in-codes.ts';
export { signInCodeEmailJob } from './infrastructure/customer-jobs.ts';
export {
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
} from './interface/customer-jobs.processor.ts';
export type { OrderTotals } from './application/ports.ts';
export { OrderCustomers } from './application/order-customers.ts';
export { ShopperSessions } from './interface/shopper-sessions.ts';

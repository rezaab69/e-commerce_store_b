// The public interface of the customers module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { CustomersModule, CustomersWorkerModule } from './customers.module.ts';
export {
  SignInCleanupProcessor,
  SignInCleanupScheduleProcessor,
  SignInCodeEmailProcessor,
} from './interface/customer-jobs.processor.ts';
export type { OrderTotals } from './application/ports.ts';
export { OrderCustomers } from './application/order-customers.ts';
export { ShopperSessions } from './interface/shopper-sessions.ts';

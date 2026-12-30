// The public interface of the payments module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { PaymentsModule, PaymentsWorkerModule } from './payments.module.ts';
/** For the checkout (P4-WP7): what a shopper may pay with, and the payments themselves. */
export { type OfferedMethod, PaymentMethods } from './application/methods.ts';
export {
  PaymentSessions,
  type RefundOutcome,
  SESSION_LIFETIME_MS,
} from './application/sessions.ts';
export { PaymentReconciliation, type Reconciliation } from './application/reconciling.ts';
/** For the orders module (P4-WP8). */
export {
  type HeldPayment,
  OrderPayments,
  type PaymentSignals,
  type PaymentStanding,
} from './application/order-payments.ts';
export type {
  OrderTransactionRecord,
  PaymentDispute,
  PaymentSession,
} from './application/ports.ts';
export type { PaymentMethod } from './domain/method.ts';
export {
  PaymentCheckProcessor,
  PaymentNightlyProcessor,
  PaymentNightlyScheduleProcessor,
  PaymentNotificationProcessor,
} from './interface/payment.processors.ts';

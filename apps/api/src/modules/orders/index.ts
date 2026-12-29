// The public interface of the orders module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export type { OrderReports, SalesRecord } from './application/ports.ts';
export { ORDER_REPORTS } from './interface/order-reports.controller.ts';
export { HeldPayments } from './application/holding.ts';
export {
  type ExportedOrder,
  type OrderExportFilter,
  OrderTransfer,
} from './application/order-transfer.ts';
export { ManageOrders } from './application/managing.ts';
export { PlaceOrder } from './application/placing.ts';
export {
  ActOnPaymentProcessor,
  PaymentActionSubscriber,
  ReviewHeldPaymentsProcessor,
} from './interface/held-payments.ts';
export { HELD_PAYMENTS_SCHEDULE } from './orders.tokens.ts';
export { DisputeNewsSubscriber } from './interface/dispute-news.ts';
export { OrderLookups } from './infrastructure/order-lookups.ts';
export type { OrderDraft, PlacedOrder } from './application/ports.ts';
export { OrdersModule, OrdersWorkerModule } from './orders.module.ts';
export { CustomerTotalsSubscriber } from './interface/customer-totals.subscriber.ts';
export { type OrderNotice, OrderNotices } from './interface/order-notices.ts';
/** For the payment integrity check of the system code (P4-WP12). */
export { makeRefundJob } from './infrastructure/refund-jobs.ts';
export { MakeRefundProcessor, RefundRequestSubscriber } from './interface/refund-requests.ts';

// The public interface of the orders module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { PlaceOrder } from './application/placing.ts';
export type { OrderDraft, PlacedOrder } from './application/ports.ts';
export { OrdersModule, OrdersWorkerModule } from './orders.module.ts';
export { CustomerTotalsSubscriber } from './interface/customer-totals.subscriber.ts';
export { type OrderNotice, OrderNotices } from './interface/order-notices.ts';
/** For the payment integrity check of the system code (P4-WP12). */
export { makeRefundJob } from './infrastructure/refund-jobs.ts';
export { MakeRefundProcessor, RefundRequestSubscriber } from './interface/refund-requests.ts';

// The public interface of the cart module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { type AbandonedCart, AbandonedCarts } from './application/abandoned.ts';
export { ABANDONED_CHECKOUTS_SCHEDULE } from './cart.tokens.ts';
export { AbandonedCheckoutsProcessor } from './interface/abandoned-carts.processor.ts';
export { type CartKey, CartUseCases, type CartView } from './application/carts.ts';
export { CartAttributions } from './infrastructure/cart-attributions.ts';
export {
  type PreparedInput,
  PreparedCartLinks,
  PreparedCarts,
  type PreparedLine,
} from './application/prepared.ts';
export { CartLocks } from './application/locks.ts';
export type { CartRecord } from './application/ports.ts';
export type { CheckoutSnapshot } from './domain/checkout.ts';
export { cartBody, imageIdsOf } from './interface/cart-bodies.ts';
export { CartModule, CartWorkerModule } from './cart.module.ts';
export {
  CartCleanupProcessor,
  CartCleanupScheduleProcessor,
} from './interface/cart-cleanup.processor.ts';

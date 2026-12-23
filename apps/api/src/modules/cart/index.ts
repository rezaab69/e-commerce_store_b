// The public interface of the cart module (system architecture §6.2): the only file
// other modules may import. Export the NestJS module and what other modules may call.
export { type CartKey, CartUseCases, type CartView } from './application/carts.ts';
export { CartLocks } from './application/locks.ts';
export type { CartRecord } from './application/ports.ts';
export type { CheckoutSnapshot } from './domain/checkout.ts';
export { CartModule, CartWorkerModule } from './cart.module.ts';
export {
  CartCleanupProcessor,
  CartCleanupScheduleProcessor,
} from './interface/cart-cleanup.processor.ts';

// The cart while it is being paid for (commerce flows §3, §6): locked with the order it becomes, its
// stock held and its discount claimed. It ends as an order (`complete`), or open again (`release`)
// when the payment comes to nothing or the shopper changes the cart. Releasing asks the payment
// provider, outside any unit of work: a payment is given up there before the cart opens, so that
// nobody pays for a cart that is no longer what they saw.
import { type AppError, appError, err, ok, type Result, type Uuid } from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CheckoutSnapshot } from '../domain/checkout.ts';
import type { CartLockDependencies, CartRecord } from './ports.ts';

const PAID = appError('cart_locked', 'This cart has been paid for and can no longer change.', {
  meta: { reason: 'paid' },
});

/** A cart that is locked, with what it is locked for. */
export interface LockedCart {
  readonly cartId: Uuid;
  readonly paymentSessionId: Uuid;
}

export class CartLocks {
  readonly #deps: CartLockDependencies;

  constructor(deps: CartLockDependencies) {
    this.#deps = deps;
  }

  /** In an open unit; with `lock`, nothing else changes the cart until the unit ends. */
  find(cartId: Uuid, options: { readonly lock: boolean }): Promise<CartRecord | null> {
    return this.#deps.carts().find(cartId, options);
  }

  /** In the unit that holds the cart's stock and claims its discount. */
  lock(cartId: Uuid, snapshot: CheckoutSnapshot, until: Date): Promise<void> {
    return this.#deps.carts().lock(cartId, snapshot, until);
  }

  /** In the unit that writes the order; the cart's stock and discount went to it. */
  complete(cartId: Uuid): Promise<void> {
    return this.#deps.carts().complete(cartId, this.#deps.clock.now());
  }

  /** Locked carts whose payment is over by `before`, the oldest first; in an open unit. */
  overdue(before: Date, limit: number): Promise<readonly LockedCart[]> {
    return this.#deps.carts().overdue(before, limit);
  }

  /**
   * Opens a locked cart again, its payment given up, its stock and discount free. A cart that is
   * not locked, or for another payment than `paymentSessionId`, stays as it is. Refused with
   * `cart_locked` once the shopper has paid, unless the money went back.
   */
  async release(
    context: StoreContext,
    cartId: Uuid,
    {
      as,
      paymentSessionId,
    }: { readonly as: 'released' | 'expired'; readonly paymentSessionId?: Uuid },
  ): Promise<Result<null, AppError>> {
    const found = await this.#deps.units.run(context, () => this.find(cartId, { lock: false }));
    const sessionId = found?.snapshot?.paymentSessionId;
    if (sessionId === undefined) return ok(null);
    if (paymentSessionId !== undefined && paymentSessionId !== sessionId) return ok(null);
    // Money that went back holds nothing: the session stays as it ended, and the cart opens.
    const isReturned = await this.#deps.units.run(context, () =>
      this.#deps.payments.isReturned(sessionId),
    );
    const canceled = isReturned ? null : await this.#deps.payments.cancel(context, sessionId);
    if (canceled === null) {
      // Nothing to give up.
    } else if (canceled.ok) {
      const { status } = canceled.value;
      if (status === 'authorized' || status === 'captured') return err(PAID);
    } else if (canceled.error.code === 'conflict') {
      return err(canceled.error.meta.reason === 'payment_busy' ? canceled.error : PAID);
    } else if (canceled.error.code === 'provider_unavailable') {
      return canceled;
    }
    // Else the process ended before the payment was opened, or the provider refuses to act on it.
    // Should that one still be paid, no order can be made of it, and it is given back.
    return this.#deps.units.run(context, async () => {
      const cart = await this.find(cartId, { lock: true });
      // Meanwhile another request released it, and may have locked it again.
      if (cart?.snapshot?.paymentSessionId !== sessionId) return ok(null);
      await this.#deps.stock.release(cartId, as);
      await this.#deps.discounts.release(cartId);
      await this.#deps.carts().unlock(cartId);
      return ok(null);
    });
  }
}

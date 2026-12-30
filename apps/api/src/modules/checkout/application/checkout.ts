// The checkout up to the payment (P4.7.1; commerce flows §3, §4, §6): how a cart can be paid, and the
// payment, which locks the cart with the order it becomes, holds its stock and claims its
// discount before the provider is asked. Manual methods and carts with nothing to pay become
// orders here at once. What a payment becomes afterwards is `completing.ts`.
import {
  type AppError,
  appError,
  err,
  type Money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CartKey, CartView } from '../../cart/index.ts';
import type { PlacedOrder } from '../../orders/index.ts';
import {
  type OfferedMethod,
  type PaymentSession,
  SESSION_LIFETIME_MS,
} from '../../payments/index.ts';
import type { CompleteCheckout, Settlement } from './completing.ts';
import { type Agreement, draftOf } from './draft.ts';
import {
  atomically,
  type Buyer,
  type CheckoutDependencies,
  type FrozenCheckout,
  patiently,
} from './ports.ts';

/** After the end of a payment, for a shopper who pays in its last moment to come back. */
const GRACE_MS = 90_000;

/** Requests on one cart at a time that make each other start over; more is not a shopper. */
const ROUNDS = 4;

const COMPLETED = appError('conflict', 'This cart has been checked out already.', {
  meta: { reason: 'completed' },
});
const CHANGED = appError('conflict', 'The cart changed meanwhile. Check the order again.', {
  meta: { reason: 'cart_changed' },
});

export interface CheckoutRequest extends Agreement {
  readonly key: CartKey;
  readonly locale: string;
  /** What the provider shows beside the payment. */
  readonly storeName: string;
}

export interface PaymentStart extends CheckoutRequest {
  readonly methodId: Uuid;
  readonly returnUrlOf: (paymentSessionId: string) => string;
}

export interface PaymentReturn {
  readonly paymentSessionId: Uuid;
  /** The query of the address the provider sent the shopper back to; a hint, never a proof. */
  readonly returned: URLSearchParams;
}

function methodNotOffered(): AppError {
  return validationError([
    {
      path: 'paymentMethodId',
      code: 'not_offered',
      message: 'This payment method is not available.',
    },
  ]);
}

function buyerOf({ cart }: CartView): Buyer {
  return { customerId: cart.customerId, acceptsMarketing: cart.marketingOptIn };
}

type Round<T> =
  | { readonly kind: 'done'; readonly value: T }
  /** The cart is being paid for otherwise: that payment is given up first. */
  | { readonly kind: 'locked'; readonly paymentSessionId: Uuid };

export class Checkout {
  readonly #deps: CheckoutDependencies;
  readonly #completion: CompleteCheckout;

  constructor(deps: CheckoutDependencies, completion: CompleteCheckout) {
    this.#deps = deps;
    this.#completion = completion;
  }

  /** How the cart can be paid; `required` is false when there is nothing to pay. */
  methods(
    context: StoreContext,
    key: CartKey,
  ): Promise<
    Result<{ readonly required: boolean; readonly methods: readonly OfferedMethod[] }, AppError>
  > {
    return this.#deps.units.run(context, async () => {
      const review = await this.#deps.carts.review(key);
      if (!review.ok) return review;
      const { total } = review.value.totals;
      if (total.amount === 0) return ok({ required: false, methods: [] });
      return ok({ required: true, methods: await this.#deps.methods.offered(total.currency) });
    });
  }

  /** Starts a payment, or answers the open one of the same method. */
  async start(
    context: StoreContext,
    request: PaymentStart,
  ): Promise<Result<PaymentSession, AppError>> {
    const frozen = await this.#rounds(context, request.key.cartId, () =>
      this.#freeze(context, request),
    );
    if (!frozen.ok) return frozen;
    const { paymentSessionId, order } = frozen.value;
    const started = await patiently(this.#deps.wait, () =>
      this.#deps.payments.start(context, {
        sessionId: paymentSessionId,
        cartId: order.cartId,
        methodId: frozen.value.methodId,
        amount: order.totals.total,
        idempotencyKey: `checkout-${paymentSessionId}`,
        description: request.storeName,
        returnUrlOf: request.returnUrlOf,
      }),
    );
    const release = () =>
      this.#deps.locks.release(context, order.cartId, { as: 'released', paymentSessionId });
    if (!started.ok) {
      // The shopper may try another method, or this one again.
      await release();
      return started;
    }
    const isWaiting = await this.#deps.units.run(context, async () => {
      const cart = await this.#deps.locks.find(order.cartId, { lock: false });
      return cart?.snapshot?.paymentSessionId === paymentSessionId;
    });
    if (isWaiting) return started;
    // The cart was changed while the provider answered: nobody may pay this one.
    const canceled = await this.#deps.payments.cancel(context, paymentSessionId);
    return canceled.ok || canceled.error.code !== 'provider_unavailable' ? err(CHANGED) : canceled;
  }

  /**
   * Completes with a payment: what the shopper's return from the provider asks for. A payment
   * without an outcome whose return says that the shopper did not pay is given up at once, rather
   * than waited for: the provider is asked again on the way, so one that was paid still counts.
   */
  async completePaid(
    context: StoreContext,
    key: CartKey,
    { paymentSessionId, returned }: PaymentReturn,
  ): Promise<Result<Settlement, AppError>> {
    const review = await this.#deps.units.run(context, () => this.#deps.carts.review(key));
    if (!review.ok) return review;
    const session = await this.#deps.payments.get(context, paymentSessionId);
    if (session?.cartId !== key.cartId) return err(notFoundError('Payment session'));
    const settled = await this.#completion.settle(context, paymentSessionId);
    const isOpen = settled.ok && settled.value.kind === 'pending';
    if (!isOpen || !this.#deps.payments.gaveUp(session, returned)) return settled;
    // Refused while it is paid, busy or out of reach: the settlement then says so.
    await this.#deps.locks.release(context, key.cartId, { as: 'released', paymentSessionId });
    return this.#completion.settle(context, paymentSessionId);
  }

  /** Completes a cart that is paid later, with a manual method, or that costs nothing. */
  completeUnpaid(
    context: StoreContext,
    request: CheckoutRequest & { readonly methodId: Uuid | null },
  ): Promise<Result<PlacedOrder, AppError>> {
    return this.#rounds(context, request.key.cartId, () =>
      atomically<Round<PlacedOrder>>(this.#deps.units, context, async () => {
        const review = await this.#deps.carts.review(request.key);
        if (!review.ok) return review;
        const view = review.value;
        const { cart } = view;
        if (cart.status === 'completed') {
          const order = await this.#completion.orderOf(cart.id);
          return order === null ? err(COMPLETED) : ok({ kind: 'done' as const, value: order });
        }
        if (cart.snapshot !== null) {
          const { paymentSessionId } = cart.snapshot;
          return ok({ kind: 'locked' as const, paymentSessionId });
        }
        const method = await this.#manualMethod(view.totals.total, request.methodId);
        if (!method.ok) return method;
        const draft = await this.#draft(view, request, method.value);
        if (!draft.ok) return draft;
        const claimed = await this.#claim(view);
        if (!claimed.ok) return claimed;
        const placed = await this.#completion.place(draft.value, buyerOf(view), {
          paid: method.value === null,
          payment: null,
        });
        return placed.ok ? ok({ kind: 'done' as const, value: placed.value }) : placed;
      }),
    );
  }

  /** Repeats `round` while the cart turns out to be locked for another payment. */
  async #rounds<T>(
    context: StoreContext,
    cartId: Uuid,
    round: () => Promise<Result<Round<T>, AppError>>,
  ): Promise<Result<T, AppError>> {
    for (let count = 0; count < ROUNDS; count += 1) {
      const result = await round();
      if (!result.ok) return result;
      if (result.value.kind === 'done') return ok(result.value.value);
      const { paymentSessionId } = result.value;
      const released = await patiently(this.#deps.wait, () =>
        this.#deps.locks.release(context, cartId, { as: 'released', paymentSessionId }),
      );
      if (!released.ok) return released;
    }
    return err(CHANGED);
  }

  /** Locks the cart with what it becomes, or finds it locked for the same method. */
  #freeze(
    context: StoreContext,
    request: PaymentStart,
  ): Promise<Result<Round<FrozenCheckout>, AppError>> {
    return atomically(this.#deps.units, context, async () => {
      const review = await this.#deps.carts.review(request.key);
      if (!review.ok) return review;
      const view = review.value;
      const { cart } = view;
      if (cart.status === 'completed') return err(COMPLETED);
      const now = this.#deps.clock.now();
      if (cart.snapshot !== null) {
        // Verified boundary: only this class locks carts, with this document.
        const known = cart.snapshot as FrozenCheckout;
        const session = await this.#deps.payments.get(context, known.paymentSessionId);
        const isUsable =
          known.methodId === request.methodId &&
          (session === null ||
            session.status === 'pending' ||
            (session.status === 'requires_action' && session.expiresAt > now));
        return ok(
          isUsable
            ? { kind: 'done' as const, value: known }
            : { kind: 'locked' as const, paymentSessionId: known.paymentSessionId },
        );
      }
      const { total } = view.totals;
      const offered = await this.#deps.methods.offered(total.currency);
      const method = offered.find(({ id }) => id === request.methodId);
      if (total.amount === 0 || method === undefined || method.manual) {
        return err(methodNotOffered());
      }
      const draft = await this.#draft(view, request, method);
      if (!draft.ok) return draft;
      const paymentSessionId = this.#deps.ids.next();
      const expiresAt = new Date(now.getTime() + SESSION_LIFETIME_MS);
      const held = await this.#deps.stock.hold(
        { cartId: cart.id, paymentSessionId, expiresAt },
        draft.value.lines.filter(({ isCustom }) => isCustom !== true),
      );
      if (!held.ok) return held;
      // Last, as its row is the one many carts share.
      const claimed = await this.#claim(view);
      if (!claimed.ok) return claimed;
      const frozen: FrozenCheckout = {
        paymentSessionId,
        methodId: method.id,
        ...((await this.#deps.settings.execute()).captureMode === 'manual' && method.canHold
          ? { isHeld: true }
          : {}),
        order: draft.value,
        buyer: buyerOf(view),
      };
      await this.#deps.locks.lock(cart.id, frozen, expiresAt);
      await this.#deps.work.settleAfter(paymentSessionId, SESSION_LIFETIME_MS + GRACE_MS);
      return ok({ kind: 'done' as const, value: frozen });
    });
  }

  async #manualMethod(
    total: Money,
    methodId: Uuid | null,
  ): Promise<Result<OfferedMethod | null, AppError>> {
    if (total.amount === 0) return ok(null);
    const offered = await this.#deps.methods.offered(total.currency);
    const method = offered.find(({ id }) => id === methodId);
    return method?.manual === true ? ok(method) : err(methodNotOffered());
  }

  async #draft(view: CartView, request: CheckoutRequest, method: OfferedMethod | null) {
    const settings = await this.#deps.settings.execute();
    return draftOf(view, settings, request, { locale: request.locale, method });
  }

  /** Claims the discounts that apply; those that do not are not in the totals either. */
  async #claim({ basket, discounts }: CartView): Promise<Result<null, AppError>> {
    const claims = discounts.flatMap(({ id, code, refusal, amount }) =>
      refusal === null && id !== null ? [{ id, code, amount }] : [],
    );
    return claims.length === 0 ? ok(null) : this.#deps.discounts.claim(claims, basket);
  }
}

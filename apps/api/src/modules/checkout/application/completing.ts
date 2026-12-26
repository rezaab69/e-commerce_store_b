// CompleteCheckout (P4.7.2; commerce flows §4.1): the one way a payment becomes an order. The
// shopper's return, a provider's notification, the end of the payment's time and the sweep all call
// `settle`, as often as they like and at the same time; a cart makes one order. The provider is
// always asked, never the caller believed, and never inside a unit of work.
import {
  type AppError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  invariant,
  moneyEquals,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CartRecord } from '../../cart/index.ts';
import type { OrderDraft, PlacedOrder } from '../../orders/index.ts';
import type { PaymentSession } from '../../payments/index.ts';
import {
  atomically,
  type Buyer,
  type CompletionDependencies,
  type FrozenCheckout,
  isBusy,
  patiently,
} from './ports.ts';

export type Settlement =
  | { readonly kind: 'order'; readonly order: PlacedOrder }
  /** No outcome yet, or another call is about to find it. */
  | { readonly kind: 'pending' }
  /** The payment came to nothing, and the cart is open again. */
  | { readonly kind: 'failed'; readonly reason: string };

/** The money arrived for a cart that is no longer what was paid for. */
const NO_ORDER = 'order_impossible';

export class CompleteCheckout {
  readonly #deps: CompletionDependencies;

  constructor(deps: CompletionDependencies) {
    this.#deps = deps;
  }

  /** Brings a payment to its end: the order, an open cart, or neither yet. */
  async settle(
    context: StoreContext,
    paymentSessionId: Uuid,
  ): Promise<Result<Settlement, AppError>> {
    const { clock, payments, wait } = this.#deps;
    const startedAt = clock.now().getTime();
    const known = await patiently(wait, () => payments.sync(context, paymentSessionId));
    if (!known.ok) {
      if (isBusy(known.error)) return ok({ kind: 'pending' });
      if (known.error.code !== 'payment_failed') return known;
      return this.#reopen(context, paymentSessionId, 'refused');
    }
    const session = known.value;
    switch (session.status) {
      case 'pending':
      case 'requires_action':
        return ok({ kind: 'pending' });
      case 'failed':
      case 'canceled':
      case 'expired':
        await this.#deps.held.follow(context, session);
        return this.#reopen(context, session.id, session.errorCode ?? session.status);
      case 'authorized':
      case 'captured':
        return this.#take(context, session, startedAt);
    }
  }

  /** The approved payment's money, and the order for it. */
  async #take(
    context: StoreContext,
    session: PaymentSession,
    startedAt: number,
  ): Promise<Result<Settlement, AppError>> {
    // Looked at before the money is taken: giving back what is only held costs nobody anything.
    const before = await this.#deps.units.run(context, () => this.#find(session, false));
    if (before.kind === 'order') {
      await this.#deps.held.follow(context, session);
      return ok(before);
    }
    if (before.kind === 'returned') return this.#reopen(context, session.id, NO_ORDER);
    if (before.kind === 'none') return this.#giveBack(context, session);
    const isHeld = before.checkout.isHeld === true && session.status === 'authorized';
    if (session.status !== 'captured' && !isHeld) {
      const captured = await patiently(this.#deps.wait, () =>
        this.#deps.payments.capture(context, session.id),
      );
      if (!captured.ok) {
        if (isBusy(captured.error)) return ok({ kind: 'pending' });
        if (captured.error.code !== 'payment_failed') return captured;
        return this.#reopen(context, session.id, 'capture_failed');
      }
    }
    const placed = await atomically(this.#deps.units, context, async () => {
      const found = await this.#find(session, true);
      if (found.kind !== 'cart') return ok({ ...found, isNew: false });
      const { order, buyer } = found.checkout;
      const made = await this.place(order, buyer, {
        paid: !isHeld,
        held: isHeld,
        payment: session,
      });
      return made.ok ? ok({ kind: 'order' as const, order: made.value, isNew: true }) : made;
    });
    if (!placed.ok) return placed;
    const outcome = placed.value;
    if (outcome.kind === 'returned') return this.#reopen(context, session.id, NO_ORDER);
    if (outcome.kind === 'none') return this.#giveBack(context, session);
    const { isNew, order } = outcome;
    if (isNew) {
      const ms = this.#deps.clock.now().getTime() - startedAt;
      this.#deps.measures.completed(session.provider, ms);
    }
    return ok({ kind: 'order', order });
  }

  /** The order a cart became, or `null`; in an open unit. */
  orderOf(cartId: Uuid): Promise<PlacedOrder | null> {
    return this.#deps.orders.ofCart(cartId);
  }

  /** What the payment is for: its order, its locked cart, or nothing any more. */
  async #find(
    { id, cartId, amount }: PaymentSession,
    lock: boolean,
  ): Promise<
    | { readonly kind: 'order'; readonly order: PlacedOrder }
    | { readonly kind: 'cart'; readonly cart: CartRecord; readonly checkout: FrozenCheckout }
    | { readonly kind: 'returned' }
    | { readonly kind: 'none' }
  > {
    const cart = await this.#deps.locks.find(cartId, { lock });
    if ((await this.#deps.payments.orderOf(id)) !== null) {
      const order = await this.#deps.orders.ofCart(cartId);
      invariant(order !== null, 'A payment that names an order has one');
      return { kind: 'order', order };
    }
    // By hand (runbook), or by an earlier try: no order is made of money that is gone.
    if (await this.#deps.payments.isReturned(id)) return { kind: 'returned' };
    // Verified boundary: only the checkout locks carts, with this document.
    const checkout = cart?.snapshot as FrozenCheckout | null | undefined;
    return cart !== null &&
      checkout?.paymentSessionId === id &&
      moneyEquals(checkout.order.totals.total, amount)
      ? { kind: 'cart', cart, checkout }
      : { kind: 'none' };
  }

  /**
   * The order of a cart, in the open unit that holds the cart's row: its customer, its stock, the
   * order itself, and the cart, discount and payment that belong to it now. What was paid is sold
   * even when the stock is gone meanwhile, and the merchant told; an order to be paid later is
   * refused instead.
   */
  async place(
    draft: OrderDraft,
    buyer: Buyer,
    {
      paid,
      held = false,
      payment,
    }: {
      readonly paid: boolean;
      /** The money waits at the provider (PAY-009). */
      readonly held?: boolean;
      readonly payment: Pick<PaymentSession, 'id' | 'provider'> | null;
    },
  ): Promise<Result<PlacedOrder, AppError>> {
    const { customers, discounts, ids, locks, measures, orders, payments, stock } = this.#deps;
    const { cartId } = draft;
    const orderId = ids.next();
    const address = draft.billingAddress ?? draft.shippingAddress;
    const customerId = await customers.customerOf({
      customerId: buyer.customerId,
      email: draft.email,
      firstName: address?.firstName ?? '',
      lastName: address?.lastName ?? '',
      phone: draft.phone,
      acceptsMarketing: buyer.acceptsMarketing,
      locale: draft.locale,
    });
    const committed = await stock.commit(
      { cartId, orderId, whenShort: payment === null ? 'refuse' : 'oversell' },
      draft.lines.filter(({ isCustom }) => isCustom !== true),
    );
    if (!committed.ok) return committed;
    const { oversold } = committed.value;
    const order = await orders.place(draft, { orderId, customerId, paid, held, oversold });
    await discounts.assignOrder(cartId, orderId, customerId);
    if (payment !== null) await payments.assignOrder(payment.id, orderId);
    await locks.complete(cartId);
    await this.#deps.drafts().placed(cartId, orderId, this.#deps.clock.now());
    await measures.placed({
      provider: payment?.provider ?? null,
      oversold: oversold.length > 0,
      test: draft.test,
    });
    return ok(order);
  }

  async #reopen(
    context: StoreContext,
    paymentSessionId: Uuid,
    reason: string,
  ): Promise<Result<Settlement, AppError>> {
    const session = await this.#deps.payments.get(context, paymentSessionId);
    if (session !== null) {
      const as = reason === 'expired' ? 'expired' : 'released';
      const released = await patiently(this.#deps.wait, () =>
        this.#deps.locks.release(context, session.cartId, { as, paymentSessionId }),
      );
      if (!released.ok) return released;
    }
    return ok({ kind: 'failed', reason });
  }

  async #giveBack(
    context: StoreContext,
    { id }: PaymentSession,
  ): Promise<Result<Settlement, AppError>> {
    this.#deps.alert('A payment arrived for a cart that no longer waits for it: it is given back', {
      storeId: context.storeId,
      payment: encodeTypeId(ID_PREFIXES.paymentSession, id),
    });
    const reversed = await patiently(this.#deps.wait, () =>
      this.#deps.payments.reverse(context, id),
    );
    if (!reversed.ok) return err(reversed.error);
    this.#deps.measures.returned();
    return this.#reopen(context, id, NO_ORDER);
  }
}

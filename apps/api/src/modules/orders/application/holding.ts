// Payments that are held until staff take them (PAY-009; P6.7.5; commerce flows §5.4), in the worker:
// what staff asked of one is asked of its provider, outside any unit of work, and the order follows
// what became of the payment, however the platform learned of it. Asking again is safe: a payment is
// taken once, and an order that has moved on is left as it is.
import { type AppError, err, ok, type Result, type Uuid } from '@sb/core';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { PaymentSession, PaymentSessions } from '../../payments/index.ts';
import { transition } from '../domain/status.ts';
import { ORDER_NOT_FOUND, OrderChanges } from './changes.ts';
import type { ManagingDependencies, OrderActor, OrderEventType, TimePosition } from './ports.ts';

const SYSTEM: OrderActor = { type: 'system', id: null };

/** How long before its end staff are reminded of a held payment. */
const REMIND_BEFORE_MS = 48 * 60 * 60_000;

const PAGE = 100;

export interface HoldingDependencies extends ManagingDependencies {
  readonly units: { run<T>(context: StoreContext, fn: () => Promise<T>): Promise<T> };
  readonly sessions: Pick<PaymentSessions, 'cancel' | 'capture' | 'orderOf' | 'sync'>;
}

export class HeldPayments {
  readonly #deps: HoldingDependencies;
  readonly #changes: OrderChanges;

  constructor(deps: HoldingDependencies) {
    this.#deps = deps;
    this.#changes = new OrderChanges(deps);
  }

  /**
   * Does what staff asked of the order's payment. `provider_unavailable` and `conflict` are worth
   * another try later.
   */
  async act(context: StoreContext, orderId: Uuid): Promise<Result<null, AppError>> {
    const { payments, orders, sessions, units } = this.#deps;
    const asked = await units.run(context, async () => {
      const found = await orders().find(orderId, { lock: false });
      if (found === null) return null;
      const payment = await payments.heldFor(orderId);
      return { action: found.order.paymentAction, sessionId: payment?.sessionId ?? null };
    });
    if (asked === null) return err(ORDER_NOT_FOUND);
    const { action, sessionId } = asked;
    if (action === null || sessionId === null) return ok(null);
    const answer =
      action === 'capture'
        ? await sessions.capture(context, sessionId)
        : await sessions.cancel(context, sessionId);
    if (answer.ok) {
      await this.follow(context, answer.value);
      return ok(null);
    }
    const { code, meta } = answer.error;
    if (
      code === 'provider_unavailable' ||
      (code === 'conflict' && meta.reason === 'payment_busy')
    ) {
      return answer;
    }
    // Refused: the provider says what the payment is now.
    const now = await sessions.sync(context, sessionId);
    if (!now.ok) return now;
    if (now.value.status !== 'authorized') {
      await this.follow(context, now.value);
      return ok(null);
    }
    await units.run(context, async () => {
      const whole = await orders().find(orderId, { lock: true });
      if (whole?.order.paymentAction !== action) return;
      await this.#changes.change(whole, { paymentAction: null }, SYSTEM, {
        type: 'capture_failed',
        data: {},
      });
    });
    return ok(null);
  }

  /** The order of a payment after what became of it; a payment without an order is the checkout's. */
  async follow(
    context: StoreContext,
    { id, status }: Pick<PaymentSession, 'id' | 'status'>,
  ): Promise<void> {
    const action =
      status === 'captured'
        ? 'capture'
        : status === 'canceled' || status === 'expired' || status === 'failed'
          ? 'void'
          : null;
    if (action === null) return;
    const { orders, sessions, units } = this.#deps;
    await units.run(context, async () => {
      const orderId = await sessions.orderOf(id);
      if (orderId === null) return;
      const whole = await orders().find(orderId, { lock: true });
      if (whole === null) return;
      const { status: open, financialStatus, fulfillmentStatus } = whole.order;
      const state = transition({ status: open, financialStatus, fulfillmentStatus }, action);
      // Taken or given up before: by another call.
      if (state === null) return;
      const type: OrderEventType = action === 'capture' ? 'paid' : 'voided';
      const changed = await this.#changes.change(whole, { ...state, paymentAction: null }, SYSTEM, {
        type,
        data: {},
      });
      await this.#changes.announce(
        action === 'capture' ? 'paid' : 'updated',
        changed.order,
        SYSTEM,
      );
    });
  }

  /**
   * Every held payment of the store, hourly: one the provider gave back is found, and staff are
   * reminded once of one that ends soon. Answers how many reminders were made, and what failed.
   */
  async review(
    context: StoreContext,
  ): Promise<{ readonly reminded: number; readonly failures: readonly string[] }> {
    const { clock, payments: ledger, orders, sessions, units } = this.#deps;
    const failures: string[] = [];
    let reminded = 0;
    let after: TimePosition | null = null;
    for (;;) {
      const position: TimePosition | null = after;
      const page = await units.run(context, async () => {
        const found = await orders().held(position, PAGE);
        const payments = [];
        for (const order of found)
          payments.push({ order, payment: await ledger.heldFor(order.id) });
        return payments;
      });
      for (const { order, payment } of page) {
        if (payment === null) continue;
        const now = await sessions.sync(context, payment.sessionId);
        if (!now.ok) {
          failures.push(now.error.code);
        } else if (now.value.status !== 'authorized') {
          await this.follow(context, now.value);
        } else if (
          payment.until !== null &&
          payment.until.getTime() - clock.now().getTime() <= REMIND_BEFORE_MS
        ) {
          reminded += (await this.#remind(context, order.id)) ? 1 : 0;
        }
      }
      const last = page.at(-1)?.order;
      if (last === undefined || page.length < PAGE) return { reminded, failures };
      after = { at: last.placedAt, id: last.id };
    }
  }

  #remind(context: StoreContext, orderId: Uuid): Promise<boolean> {
    return this.#deps.units.run(context, async () => {
      const whole = await this.#deps.orders().find(orderId, { lock: true });
      if (whole?.order.financialStatus !== 'authorized') return false;
      if (await this.#deps.orders().hasEvent(orderId, 'capture_due')) return false;
      await this.#changes.tell(orderId, SYSTEM, { type: 'capture_due', data: {} });
      await this.#changes.announce('capture_due', whole.order, SYSTEM);
      return true;
    });
  }
}

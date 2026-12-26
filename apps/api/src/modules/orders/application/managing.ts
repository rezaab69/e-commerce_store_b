// What staff do with a store's orders (P4.8.4; commerce flows §7, §8; ORD-001 to ORD-005). Every use
// case runs in the caller's open unit of work of the store. A change locks the order, asks the
// status model whether it is allowed, and writes the new version, its timeline entry and its event
// together. Sending and refunding are beside this (`fulfilling.ts`, `refunding.ts`).
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  money,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import { type OrderAction, transition } from '../domain/status.ts';
import { ORDER_NOT_FOUND, OrderChanges, type OrderView } from './changes.ts';
import type {
  CancelReason,
  ListedOrder,
  ManagingDependencies,
  OrderActor,
  OrderListQuery,
  PaymentAction,
  TimelineEntry,
  TimePosition,
} from './ports.ts';

const REFUSALS: Readonly<Record<OrderAction, string>> = {
  cancel: 'Only an open order that is not wholly fulfilled can be cancelled.',
  archive: 'Only an open order can be archived.',
  unarchive: 'The order is not archived.',
  mark_paid: 'The order does not wait for a payment.',
  capture: 'The order has no held payment.',
  void: 'The order has no held payment.',
};

const PAYMENT_BUSY = appError(
  'conflict',
  'The payment’s provider was asked already. Its answer usually takes seconds.',
  { meta: { reason: 'payment_busy' } },
);

export type OrderUpdate =
  | { readonly kind: 'updated'; readonly view: OrderView }
  /** The order changed since the version the caller read. */
  | { readonly kind: 'conflict'; readonly current: OrderView };

export class ManageOrders {
  readonly #deps: ManagingDependencies;
  readonly #changes: OrderChanges;

  constructor(deps: ManagingDependencies, changes: OrderChanges = new OrderChanges(deps)) {
    this.#deps = deps;
    this.#changes = changes;
  }

  list(query: OrderListQuery): Promise<readonly ListedOrder[]> {
    return this.#deps.orders().list(query);
  }

  async get(id: Uuid): Promise<Result<OrderView, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: false });
    return found === null ? err(ORDER_NOT_FOUND) : ok(await this.#changes.view(found));
  }

  /** Replaces the tags. The same tags change nothing. */
  async tag(
    id: Uuid,
    expectedVersion: number,
    tags: readonly string[],
    actor: OrderActor,
  ): Promise<Result<OrderUpdate, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return err(ORDER_NOT_FOUND);
    const { order } = found;
    if (order.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.#changes.view(found) });
    }
    const added = tags.filter((tag) => !order.tags.includes(tag));
    const removed = order.tags.filter((tag) => !tags.includes(tag));
    if (added.length === 0 && removed.length === 0) {
      return ok({ kind: 'updated', view: await this.#changes.view(found) });
    }
    const changed = await this.#changes.change(found, { tags }, actor, {
      type: 'tags_changed',
      data: { added, removed },
    });
    await this.#changes.announce('updated', changed.order, actor);
    return ok({ kind: 'updated', view: await this.#changes.view(changed) });
  }

  /**
   * Frees what the order still has committed, to be sold again with `restock`. Money that was
   * received stays recorded as paid, until it is refunded.
   */
  async cancel(
    id: Uuid,
    how: { readonly reason: CancelReason; readonly restock: boolean; readonly note: string },
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const allowed = await this.#allowed(id, 'cancel');
    if (!allowed.ok) return allowed;
    const { found, state } = allowed.value;
    await this.#deps.stock.releaseOrder(id, { restock: how.restock, actor });
    const changed = await this.#changes.change(
      found,
      { ...state, cancelReason: how.reason, cancelledAt: this.#deps.clock.now() },
      actor,
      {
        type: 'cancelled',
        data: { reason: how.reason, restocked: how.restock },
        message: how.note === '' ? null : how.note,
      },
    );
    await this.#changes.announce('cancelled', changed.order, actor);
    return ok(await this.#changes.view(changed));
  }

  async archive(id: Uuid, actor: OrderActor): Promise<Result<OrderView, AppError>> {
    return this.#filed(id, 'archive', 'archived', actor);
  }

  async unarchive(id: Uuid, actor: OrderActor): Promise<Result<OrderView, AppError>> {
    return this.#filed(id, 'unarchive', 'unarchived', actor);
  }

  /** The whole total, received outside the platform (commerce flows §4.2). */
  async markPaid(id: Uuid, actor: OrderActor): Promise<Result<OrderView, AppError>> {
    const allowed = await this.#allowed(id, 'mark_paid');
    if (!allowed.ok) return allowed;
    const { found, state } = allowed.value;
    const { amounts, currencyCode, payment } = found.order;
    // Verified boundary: an order is written in its store's currency, which the platform knows.
    const total = money(amounts.total, currencyCode as CurrencyCode);
    // An order that costs nothing was placed as paid, so there is a payment and an amount.
    await this.#deps.payments.received(id, payment?.provider ?? 'manual', total);
    const changed = await this.#changes.change(found, state, actor, { type: 'paid', data: {} });
    await this.#changes.announce('paid', changed.order, actor);
    return ok(await this.#changes.view(changed));
  }

  /**
   * Asks for a held payment to be taken or given up (PAY-009): the worker asks its provider, as no
   * unit of work spans that, and `HeldPayments` says what became of it.
   */
  async askOfPayment(
    id: Uuid,
    action: PaymentAction,
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const allowed = await this.#allowed(id, action);
    if (!allowed.ok) return allowed;
    const { found } = allowed.value;
    if (found.order.paymentAction !== null) return err(PAYMENT_BUSY);
    const changed = await this.#changes.change(found, { paymentAction: action }, actor, {
      type: action === 'capture' ? 'capture_requested' : 'void_requested',
      data: {},
    });
    await this.#changes.announce('payment_action_requested', changed.order, actor);
    return ok(await this.#changes.view(changed));
  }

  /** A staff member's note on the timeline. It changes nothing of the order. */
  async comment(
    id: Uuid,
    message: string,
    actor: OrderActor,
  ): Promise<Result<TimelineEntry, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: false });
    if (found === null) return err(ORDER_NOT_FOUND);
    return ok(await this.#changes.tell(id, actor, { type: 'comment', data: {}, message }));
  }

  /** The newest first. */
  async timeline(
    id: Uuid,
    after: TimePosition | null,
    limit: number,
  ): Promise<Result<readonly TimelineEntry[], AppError>> {
    const found = await this.#deps.orders().find(id, { lock: false });
    if (found === null) return err(ORDER_NOT_FOUND);
    return ok(await this.#deps.orders().timeline(id, after, limit));
  }

  async #filed(
    id: Uuid,
    action: 'archive' | 'unarchive',
    type: 'archived' | 'unarchived',
    actor: OrderActor,
  ): Promise<Result<OrderView, AppError>> {
    const allowed = await this.#allowed(id, action);
    if (!allowed.ok) return allowed;
    const { found, state } = allowed.value;
    const changed = await this.#changes.change(found, state, actor, { type, data: {} });
    await this.#changes.announce('updated', changed.order, actor);
    return ok(await this.#changes.view(changed));
  }

  /** The order, locked, and its statuses after `action`; `conflict` when it is not allowed. */
  async #allowed(id: Uuid, action: OrderAction) {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return err(ORDER_NOT_FOUND);
    const { status, financialStatus, fulfillmentStatus } = found.order;
    const state = transition({ status, financialStatus, fulfillmentStatus }, action);
    return state === null ? err(appError('conflict', REFUSALS[action])) : ok({ found, state });
  }
}

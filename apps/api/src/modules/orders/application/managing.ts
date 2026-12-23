// What staff do with a store's orders (P4.8.4; commerce flows §7, §8; ORD-001 to ORD-005). Every use
// case runs in the caller's open unit of work of the store. A change locks the order, asks the
// status model whether it is allowed, and writes the new version, its timeline entry and its event
// together. None of them calls a provider: giving money back is P4-WP9's.
import {
  type AppError,
  appError,
  type CurrencyCode,
  err,
  money,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { OrderTransactionRecord } from '../../payments/index.ts';
import { type OrderAction, transition } from '../domain/status.ts';
import type {
  CancelReason,
  ListedOrder,
  ManagingDependencies,
  OrderActor,
  OrderEventData,
  OrderEventType,
  OrderListQuery,
  OrderRecord,
  TimelineEntry,
  TimePosition,
  WholeOrder,
} from './ports.ts';

const ORDER_NOT_FOUND = notFoundError('Order');

const REFUSALS: Readonly<Record<OrderAction, string>> = {
  cancel: 'Only an open order that is not wholly fulfilled can be cancelled.',
  archive: 'Only an open order can be archived.',
  unarchive: 'The order is not archived.',
  mark_paid: 'The order does not wait for a payment.',
};

interface NewEntry {
  readonly type: OrderEventType;
  readonly data: OrderEventData;
  readonly message?: string | null;
}

/** An order with its payments. */
export interface OrderView extends WholeOrder {
  readonly transactions: readonly OrderTransactionRecord[];
}

export type OrderUpdate =
  | { readonly kind: 'updated'; readonly view: OrderView }
  /** The order changed since the version the caller read. */
  | { readonly kind: 'conflict'; readonly current: OrderView };

export class ManageOrders {
  readonly #deps: ManagingDependencies;

  constructor(deps: ManagingDependencies) {
    this.#deps = deps;
  }

  list(query: OrderListQuery): Promise<readonly ListedOrder[]> {
    return this.#deps.orders().list(query);
  }

  async get(id: Uuid): Promise<Result<OrderView, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: false });
    return found === null ? err(ORDER_NOT_FOUND) : ok(await this.#view(found));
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
      return ok({ kind: 'conflict', current: await this.#view(found) });
    }
    const added = tags.filter((tag) => !order.tags.includes(tag));
    const removed = order.tags.filter((tag) => !tags.includes(tag));
    if (added.length === 0 && removed.length === 0) {
      return ok({ kind: 'updated', view: await this.#view(found) });
    }
    const changed = await this.#change(found, { tags }, actor, {
      type: 'tags_changed',
      data: { added, removed },
    });
    await this.#announce('updated', changed.order, actor);
    return ok({ kind: 'updated', view: await this.#view(changed) });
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
    const changed = await this.#change(
      found,
      { ...state, cancelReason: how.reason, cancelledAt: this.#deps.clock.now() },
      actor,
      {
        type: 'cancelled',
        data: { reason: how.reason, restocked: how.restock },
        message: how.note === '' ? null : how.note,
      },
    );
    await this.#announce('cancelled', changed.order, actor);
    return ok(await this.#view(changed));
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
    const changed = await this.#change(found, state, actor, { type: 'paid', data: {} });
    await this.#announce('paid', changed.order, actor);
    return ok(await this.#view(changed));
  }

  /** A staff member's note on the timeline. It changes nothing of the order. */
  async comment(
    id: Uuid,
    message: string,
    actor: OrderActor,
  ): Promise<Result<TimelineEntry, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: false });
    if (found === null) return err(ORDER_NOT_FOUND);
    return ok(await this.#tell(id, actor, { type: 'comment', data: {}, message }));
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
    const changed = await this.#change(found, state, actor, { type, data: {} });
    await this.#announce('updated', changed.order, actor);
    return ok(await this.#view(changed));
  }

  /** The order, locked, and its statuses after `action`; `conflict` when it is not allowed. */
  async #allowed(id: Uuid, action: OrderAction) {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return err(ORDER_NOT_FOUND);
    const { status, financialStatus, fulfillmentStatus } = found.order;
    const state = transition({ status, financialStatus, fulfillmentStatus }, action);
    return state === null ? err(appError('conflict', REFUSALS[action])) : ok({ found, state });
  }

  async #change(
    whole: WholeOrder,
    change: Partial<OrderRecord>,
    actor: OrderActor,
    entry: NewEntry,
  ): Promise<WholeOrder> {
    const order: OrderRecord = {
      ...whole.order,
      ...change,
      version: whole.order.version + 1,
      updatedAt: this.#deps.clock.now(),
    };
    await this.#deps.orders().update(order);
    await this.#tell(order.id, actor, entry);
    return { ...whole, order };
  }

  async #tell(orderId: Uuid, actor: OrderActor, entry: NewEntry): Promise<TimelineEntry> {
    const told = {
      message: null,
      ...entry,
      id: this.#deps.ids.next(),
      actor,
      createdAt: this.#deps.clock.now(),
    };
    await this.#deps.orders().addEvent(orderId, told);
    return told;
  }

  #announce(
    kind: 'paid' | 'cancelled' | 'updated',
    order: OrderRecord,
    actor: OrderActor,
  ): Promise<void> {
    return this.#deps.events.record(kind, order, actor, this.#deps.clock.now());
  }

  async #view(whole: WholeOrder): Promise<OrderView> {
    return { ...whole, transactions: await this.#deps.payments.ofOrder(whole.order.id) };
  }
}

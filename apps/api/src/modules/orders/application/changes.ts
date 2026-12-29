// How every use case changes an order: the new version, its timeline entry and its event are
// written together, in the caller's open unit of work, on an order the caller has locked.
import { appError, type AppError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';

import type { OrderTransactionRecord, PaymentSignals } from '../../payments/index.ts';
import type {
  ManagingDependencies,
  OrderActor,
  OrderEventData,
  OrderEventKind,
  OrderEventType,
  OrderRecord,
  TimelineEntry,
  WholeOrder,
} from './ports.ts';

export const ORDER_NOT_FOUND = notFoundError('Order');

const REFUND_PENDING = appError(
  'conflict',
  'A refund of this order is being made. Try again once it is done.',
  { meta: { reason: 'refund_pending' } },
);

interface NewEntry {
  readonly type: OrderEventType;
  readonly data: OrderEventData;
  readonly message?: string | null;
}

/** An order with its payments. */
export interface OrderView extends WholeOrder, PaymentSignals {
  readonly transactions: readonly OrderTransactionRecord[];
  /** Until when a held payment can be taken; `null` for any other, or when nobody knows. */
  readonly heldUntil: Date | null;
}

export class OrderChanges {
  readonly #deps: Pick<ManagingDependencies, 'clock' | 'ids' | 'orders' | 'events' | 'payments'>;

  constructor(
    deps: Pick<ManagingDependencies, 'clock' | 'ids' | 'orders' | 'events' | 'payments'>,
  ) {
    this.#deps = deps;
  }

  /** The order, locked, while no refund of it is pending: that decides what else can be done. */
  async lockSettled(id: Uuid): Promise<Result<WholeOrder, AppError>> {
    const found = await this.#deps.orders().find(id, { lock: true });
    if (found === null) return err(ORDER_NOT_FOUND);
    return found.refunds.some(({ status }) => status === 'pending')
      ? err(REFUND_PENDING)
      : ok(found);
  }

  async change(
    whole: WholeOrder,
    change: Partial<OrderRecord>,
    actor: OrderActor,
    entry: NewEntry | null,
  ): Promise<WholeOrder> {
    const order: OrderRecord = {
      ...whole.order,
      ...change,
      version: whole.order.version + 1,
      updatedAt: this.#deps.clock.now(),
    };
    await this.#deps.orders().update(order);
    if (entry !== null) await this.tell(order.id, actor, entry);
    return { ...whole, order };
  }

  async tell(orderId: Uuid, actor: OrderActor, entry: NewEntry): Promise<TimelineEntry> {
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

  announce(
    kind: Exclude<OrderEventKind, 'placed'>,
    order: OrderRecord,
    actor: OrderActor,
    about?: Uuid,
  ): Promise<void> {
    return this.#deps.events.record(kind, order, actor, this.#deps.clock.now(), about);
  }

  async view(whole: WholeOrder): Promise<OrderView> {
    const { id, financialStatus } = whole.order;
    const held = financialStatus === 'authorized' ? await this.#deps.payments.heldFor(id) : null;
    return {
      ...whole,
      transactions: await this.#deps.payments.ofOrder(id),
      ...(await this.#deps.payments.signals(id)),
      heldUntil: held?.until ?? null,
    };
  }
}

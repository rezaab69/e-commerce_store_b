// The events of an order into the outbox of the open unit of work, with who caused them.
import {
  captureDue,
  fulfillmentUpdated,
  orderCancelled,
  orderFulfilled,
  orderPaid,
  orderPlaced,
  orderRefunded,
  orderUpdated,
  paymentActionRequested,
  refundRequested,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { OrderEvents } from '../application/ports.ts';

const DEFINITIONS = {
  placed: orderPlaced,
  paid: orderPaid,
  cancelled: orderCancelled,
  updated: orderUpdated,
  payment_action_requested: paymentActionRequested,
  capture_due: captureDue,
} as const;

const SENT = { fulfilled: orderFulfilled, tracking_updated: fulfillmentUpdated } as const;
const REFUNDS = { refund_requested: refundRequested, refunded: orderRefunded } as const;

const has = <K extends string>(kinds: Readonly<Record<K, unknown>>, kind: string): kind is K =>
  kind in kinds;

export class OutboxOrderEvents implements OrderEvents {
  readonly #units: Pick<UnitOfWork, 'controlTransaction' | 'context'>;

  constructor(units: Pick<UnitOfWork, 'controlTransaction' | 'context'>) {
    this.#units = units;
  }

  async record(
    ...[kind, order, actor, occurredAt, about]: Parameters<OrderEvents['record']>
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Order events are recorded in a unit of work');
    const event = {
      aggregateId: order.id,
      storeId: this.#units.context.storeId,
      actor,
      occurredAt,
    };
    const data = { orderId: encodeTypeId(ID_PREFIXES.order, order.id), test: order.test };
    if (has(DEFINITIONS, kind)) {
      await recordEvent(transaction, DEFINITIONS[kind], { ...event, data });
      return;
    }
    invariant(about !== undefined, `An event ${kind} names what it is about`);
    if (has(SENT, kind)) {
      const fulfillmentId = encodeTypeId(ID_PREFIXES.fulfillment, about);
      await recordEvent(transaction, SENT[kind], { ...event, data: { ...data, fulfillmentId } });
      return;
    }
    const refundId = encodeTypeId(ID_PREFIXES.refund, about);
    await recordEvent(transaction, REFUNDS[kind], { ...event, data: { ...data, refundId } });
  }
}

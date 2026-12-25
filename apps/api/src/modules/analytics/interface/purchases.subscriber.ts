// `order.placed` (ANL-003; P6.4.1): the end of a visit, taken from the order itself and not from a
// browser, which may leave before it could say so.
import { type EventEnvelope, orderPlaced } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { OrderLookups } from '../../orders/index.ts';
import type { RecordPurchases } from '../application/recording.ts';

export class PurchasesSubscriber implements EventSubscriber {
  readonly name = 'analytics.purchases';
  readonly events = [orderPlaced];
  readonly #record: Pick<RecordPurchases, 'execute'>;
  readonly #orders: Pick<OrderLookups, 'placed'>;

  constructor(record: Pick<RecordPurchases, 'execute'>, orders: Pick<OrderLookups, 'placed'>) {
    this.#record = record;
    this.#orders = orders;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { orderId } = orderPlaced.data.parse(event.data);
    const id = decodeTypeId(ID_PREFIXES.order, orderId);
    if (!id.ok) throw new UnrecoverableError(`${orderId} is no order identifier`);
    const placed = await this.#orders.placed(id.value);
    if (placed !== null) await this.#record.execute(id.value, placed);
  }
}

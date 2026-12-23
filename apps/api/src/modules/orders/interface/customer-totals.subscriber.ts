// What a customer's orders add up to (P4.8.6; CUS-001), kept from the events of orders. It counts
// the orders again each time instead of adding to a sum, so an event that is late, repeated or out
// of order leaves the right totals. It lives here and not with customers, which know no orders.
import {
  type EventEnvelope,
  orderCancelled,
  orderPaid,
  orderPlaced,
  orderRefunded,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { OrderCustomers } from '../../customers/index.ts';
import type { OrderRepository } from '../application/ports.ts';

export class CustomerTotalsSubscriber implements EventSubscriber {
  readonly name = 'orders.customer_totals';
  readonly events = [orderPlaced, orderPaid, orderCancelled, orderRefunded];
  readonly #orders: () => Pick<OrderRepository, 'find' | 'totalsOf'>;
  readonly #customers: Pick<OrderCustomers, 'recount'>;

  constructor(
    orders: () => Pick<OrderRepository, 'find' | 'totalsOf'>,
    customers: Pick<OrderCustomers, 'recount'>,
  ) {
    this.#orders = orders;
    this.#customers = customers;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { orderId } = orderPlaced.data.parse(event.data);
    const id = decodeTypeId(ID_PREFIXES.order, orderId);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!id.ok) throw new UnrecoverableError(`${orderId} is not an order`);
    const found = await this.#orders().find(id.value, { lock: false });
    const customerId = found?.order.customerId ?? null;
    if (customerId === null) return;
    await this.#customers.recount(customerId, () => this.#orders().totalsOf(customerId));
  }
}

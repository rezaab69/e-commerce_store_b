// `order.placed` and `order.paid` into the outbox of the open unit of work, by the order's customer.
import { orderPaid, orderPlaced } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { OrderEvents } from '../application/ports.ts';

const DEFINITIONS = { placed: orderPlaced, paid: orderPaid } as const;

export class OutboxOrderEvents implements OrderEvents {
  readonly #units: Pick<UnitOfWork, 'controlTransaction' | 'context'>;

  constructor(units: Pick<UnitOfWork, 'controlTransaction' | 'context'>) {
    this.#units = units;
  }

  async record(...[kind, order, occurredAt]: Parameters<OrderEvents['record']>): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Order events are recorded in a unit of work');
    await recordEvent(transaction, DEFINITIONS[kind], {
      aggregateId: order.id,
      storeId: this.#units.context.storeId,
      actor:
        order.customerId === null
          ? { type: 'system', id: null }
          : { type: 'shopper', id: order.customerId },
      occurredAt,
      data: { orderId: encodeTypeId(ID_PREFIXES.order, order.id), test: order.test },
    });
  }
}

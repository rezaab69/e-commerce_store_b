// `customer.created` and `customer.updated` into the outbox of the current unit of work, with who
// caused them: the merchant, the shopper, or the system.
import { customerCreated, customerUpdated } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { CustomerEventKind, CustomerEvents } from '../application/ports.ts';

const DEFINITIONS = { created: customerCreated, updated: customerUpdated } as const;

export class OutboxCustomerEvents implements CustomerEvents {
  readonly #units: UnitOfWork;

  constructor(units: UnitOfWork) {
    this.#units = units;
  }

  async record(
    kind: CustomerEventKind,
    customerId: Uuid,
    by: 'context' | 'shopper',
    occurredAt: Date,
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Customer events are recorded in a unit of work');
    const { context } = this.#units;
    await recordEvent(transaction, DEFINITIONS[kind], {
      aggregateId: customerId,
      storeId: context.storeId,
      actor:
        by === 'shopper'
          ? { type: 'shopper', id: customerId }
          : context.actor.kind === 'user'
            ? { type: 'user', id: context.actor.userId }
            : { type: 'system', id: null },
      occurredAt,
      data: { customerId: encodeTypeId(ID_PREFIXES.customer, customerId) },
    });
  }
}

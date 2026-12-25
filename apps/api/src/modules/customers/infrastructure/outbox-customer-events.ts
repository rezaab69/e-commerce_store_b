// `customer.created` and `customer.updated` into the outbox of the current unit of work, with who
// caused them: the merchant, the shopper, or the system.
import { customerCreated, customerUpdated } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type IdGenerator, invariant, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type {
  CustomerEventKind,
  CustomerEvents,
  CustomerRepository,
} from '../application/ports.ts';
import type { Happening } from '../domain/timeline.ts';

const DEFINITIONS = { created: customerCreated, updated: customerUpdated } as const;

export class OutboxCustomerEvents implements CustomerEvents {
  readonly #units: UnitOfWork;
  readonly #ids: IdGenerator;
  readonly #customers: () => Pick<CustomerRepository, 'insertEntry'>;

  constructor(
    units: UnitOfWork,
    ids: IdGenerator,
    customers: () => Pick<CustomerRepository, 'insertEntry'>,
  ) {
    this.#units = units;
    this.#ids = ids;
    this.#customers = customers;
  }

  async record(
    kind: CustomerEventKind,
    customerId: Uuid,
    by: 'context' | 'shopper',
    occurredAt: Date,
    happenings: readonly Happening[] = [],
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Customer events are recorded in a unit of work');
    const { context } = this.#units;
    const actor =
      by === 'shopper'
        ? ({ type: 'shopper', id: customerId } as const)
        : context.actor.kind === 'user'
          ? ({ type: 'user', id: context.actor.userId } as const)
          : ({ type: 'system', id: null } as const);
    for (const { type, ...data } of happenings) {
      await this.#customers().insertEntry(
        customerId,
        { id: this.#ids.next(), type, message: null, data, actor, createdAt: occurredAt },
        null,
      );
    }
    await recordEvent(transaction, DEFINITIONS[kind], {
      aggregateId: customerId,
      storeId: context.storeId,
      actor,
      occurredAt,
      data: { customerId: encodeTypeId(ID_PREFIXES.customer, customerId) },
    });
  }
}

// `checkout.started` and `checkout.abandoned` into the outbox of the open unit of work. A guest has no identifier
// to name as the actor, so it is the system.
import { checkoutAbandoned, checkoutStarted } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { CartEvents } from '../application/ports.ts';

export class OutboxCartEvents implements CartEvents {
  readonly #units: Pick<UnitOfWork, 'controlTransaction' | 'context'>;

  constructor(units: Pick<UnitOfWork, 'controlTransaction' | 'context'>) {
    this.#units = units;
  }

  checkoutStarted(cartId: Uuid, occurredAt: Date): Promise<void> {
    return this.#record(checkoutStarted, cartId, occurredAt);
  }

  checkoutAbandoned(cartId: Uuid, occurredAt: Date): Promise<void> {
    return this.#record(checkoutAbandoned, cartId, occurredAt);
  }

  async #record(
    event: typeof checkoutStarted | typeof checkoutAbandoned,
    cartId: Uuid,
    occurredAt: Date,
  ): Promise<void> {
    const transaction = this.#units.controlTransaction();
    invariant(transaction !== undefined, 'Cart events are recorded in a unit of work');
    await recordEvent(transaction, event, {
      aggregateId: cartId,
      storeId: this.#units.context.storeId,
      actor: { type: 'system', id: null },
      occurredAt,
      data: { cartId: encodeTypeId(ID_PREFIXES.cart, cartId) },
    });
  }
}

// `checkout.abandoned` (CHK-010; P6.3.2): the email that brings the shopper back is logged and queued
// here, if the store sends one and the shopper agreed to such emails.
import { checkoutAbandoned, type EventEnvelope } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { RecoverCheckouts } from '../application/recovering.ts';

export class AbandonedCheckoutsSubscriber implements EventSubscriber {
  readonly name = 'notifications.abandoned_checkouts';
  readonly events = [checkoutAbandoned];
  readonly #recover: Pick<RecoverCheckouts, 'announce'>;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(recover: Pick<RecoverCheckouts, 'announce'>, units: Pick<UnitOfWork, 'context'>) {
    this.#recover = recover;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { cartId } = checkoutAbandoned.data.parse(event.data);
    const id = decodeTypeId(ID_PREFIXES.cart, cartId);
    if (!id.ok) throw new UnrecoverableError(`${cartId} is no cart identifier`);
    await this.#recover.announce(this.#units.context.storeId, id.value);
  }
}

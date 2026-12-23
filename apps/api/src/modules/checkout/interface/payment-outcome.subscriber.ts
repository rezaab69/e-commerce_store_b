// The checkout follows its payments (P4.7.3; commerce flows §4.1): a payment that was approved,
// taken or refused, however the platform learned of it, is settled in a job of its own, since that
// asks the provider and an event is handled in one unit of work.
import {
  type EventEnvelope,
  paymentAuthorized,
  paymentCaptured,
  paymentFailed,
} from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { QueuedCheckoutWork } from '../infrastructure/checkout-jobs.ts';

export class PaymentOutcomeSubscriber implements EventSubscriber {
  readonly name = 'checkout.settle_payment';
  readonly events = [paymentAuthorized, paymentCaptured, paymentFailed];
  readonly #work: Pick<QueuedCheckoutWork, 'settleNow'>;

  constructor(work: Pick<QueuedCheckoutWork, 'settleNow'>) {
    this.#work = work;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { paymentSessionId } = paymentAuthorized.data.parse(event.data);
    const sessionId = decodeTypeId(ID_PREFIXES.paymentSession, paymentSessionId);
    // The envelope was checked against its contract: a wrong prefix is a defect of the producer.
    if (!sessionId.ok) throw new UnrecoverableError(`${paymentSessionId} is not a payment session`);
    await this.#work.settleNow(sessionId.value, event.id);
  }
}

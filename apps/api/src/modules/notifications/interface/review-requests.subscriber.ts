// `review.requested` (CAT-011): the email that asks for reviews is logged and queued here.
import { type EventEnvelope, reviewRequested } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES } from '@sb/core';
import { UnrecoverableError } from 'bullmq';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { EventSubscriber } from '../../../runtime/events/subscriber.ts';
import type { InviteReviews } from '../application/inviting-reviews.ts';

export class ReviewRequestsSubscriber implements EventSubscriber {
  readonly name = 'notifications.review_requests';
  readonly events = [reviewRequested];
  readonly #invite: Pick<InviteReviews, 'announce'>;
  readonly #units: Pick<UnitOfWork, 'context'>;

  constructor(invite: Pick<InviteReviews, 'announce'>, units: Pick<UnitOfWork, 'context'>) {
    this.#invite = invite;
    this.#units = units;
  }

  async handle(event: EventEnvelope): Promise<void> {
    const { orderId } = reviewRequested.data.parse(event.data);
    const id = decodeTypeId(ID_PREFIXES.order, orderId);
    if (!id.ok) throw new UnrecoverableError(`${orderId} is no order identifier`);
    await this.#invite.announce(this.#units.context.storeId, id.value);
  }
}

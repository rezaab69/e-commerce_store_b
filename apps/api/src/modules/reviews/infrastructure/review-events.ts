// `review.changed` and `review.requested` into the outbox of the open unit of work: the storefront's
// caches follow the first, the email that asks for a review the second.
import { reviewChanged, reviewRequested } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { ReviewDependencies } from '../application/ports.ts';

export function reviewEvents(
  units: Pick<UnitOfWork, 'controlTransaction' | 'context'>,
): ReviewDependencies['events'] {
  const outbox = () => {
    const transaction = units.controlTransaction();
    invariant(transaction !== undefined, 'Events of reviews are recorded in a unit of work');
    return transaction;
  };
  return {
    changed: async ({ id, productId }, occurredAt) => {
      const { actor, storeId } = units.context;
      await recordEvent(outbox(), reviewChanged, {
        aggregateId: id,
        storeId,
        actor:
          actor.kind === 'user' ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
        occurredAt,
        data: {
          reviewId: encodeTypeId(ID_PREFIXES.review, id),
          productId: encodeTypeId(ID_PREFIXES.product, productId),
        },
      });
    },
    requested: async (orderId, occurredAt) => {
      await recordEvent(outbox(), reviewRequested, {
        aggregateId: orderId,
        storeId: units.context.storeId,
        actor: { type: 'system', id: null },
        occurredAt,
        data: { orderId: encodeTypeId(ID_PREFIXES.order, orderId) },
      });
    },
  };
}

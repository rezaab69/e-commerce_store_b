// `draft_order.sent` into the outbox of the open unit of work (ORD-008): the email follows it.
import { draftOrderSent } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant, type Uuid } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { DraftOrderDependencies } from '../application/draft-orders.ts';

export function draftOrderEvents(
  units: Pick<UnitOfWork, 'controlTransaction' | 'context'>,
): DraftOrderDependencies['events'] {
  return {
    sent: async ({ id, cartId }, by: Uuid | null, occurredAt) => {
      const transaction = units.controlTransaction();
      invariant(transaction !== undefined, 'Events of drafts are recorded in a unit of work');
      await recordEvent(transaction, draftOrderSent, {
        aggregateId: id,
        storeId: units.context.storeId,
        actor: by === null ? { type: 'system', id: null } : { type: 'user', id: by },
        occurredAt,
        data: {
          draftOrderId: encodeTypeId(ID_PREFIXES.draftOrder, id),
          cartId: encodeTypeId(ID_PREFIXES.cart, cartId),
        },
      });
    },
  };
}

// `metafields.changed` and `metafield_definition.changed` into the outbox of the open unit of work:
// the storefront's caches follow them. The values of customers and orders are in no answer that is
// cached, so nothing is told of them.
import { metafieldDefinitionChanged, metafieldsChanged } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { MetafieldEvents } from '../application/ports.ts';

const SHOWN = ['product', 'variant', 'collection'] as const;

export function metafieldEvents(
  units: Pick<UnitOfWork, 'controlTransaction' | 'context'>,
): MetafieldEvents {
  const outbox = () => {
    const transaction = units.controlTransaction();
    invariant(transaction !== undefined, 'Events of custom data are recorded in a unit of work');
    const { actor, storeId } = units.context;
    return {
      transaction,
      storeId,
      actor:
        actor.kind === 'user'
          ? ({ type: 'user', id: actor.userId } as const)
          : ({ type: 'system', id: null } as const),
    };
  };
  return {
    valuesChanged: async (owners, occurredAt) => {
      const { transaction, storeId, actor } = outbox();
      for (const { type, id } of owners) {
        const shown = SHOWN.find((known) => known === type);
        if (shown === undefined) continue;
        await recordEvent(transaction, metafieldsChanged, {
          aggregateId: storeId,
          storeId,
          actor,
          occurredAt,
          data: { ownerType: shown, ownerId: encodeTypeId(ID_PREFIXES[shown], id) },
        });
      }
    },
    definitionChanged: async (id, occurredAt) => {
      const { transaction, storeId, actor } = outbox();
      await recordEvent(transaction, metafieldDefinitionChanged, {
        aggregateId: id,
        storeId,
        actor,
        occurredAt,
        data: { metafieldDefinitionId: encodeTypeId(ID_PREFIXES.metafieldDefinition, id) },
      });
    },
  };
}

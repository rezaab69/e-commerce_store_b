// The events of domains into the outbox of the current unit of work, with whoever acted as actor.
import { domainPrimaryChanged, domainRemoved, domainVerified } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, invariant } from '@sb/core';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { recordEvent } from '../../../runtime/events/record-event.ts';
import type { DomainEvents, StoreDomain } from '../application/custom-domains.ts';

export function outboxDomainEvents(units: UnitOfWork): DomainEvents {
  const record =
    (definition: typeof domainVerified | typeof domainRemoved | typeof domainPrimaryChanged) =>
    async ({ id, hostname }: StoreDomain, occurredAt: Date): Promise<void> => {
      const transaction = units.controlTransaction();
      invariant(transaction !== undefined, 'Domain events are recorded in a unit of work');
      const { storeId, actor } = units.context;
      await recordEvent(transaction, definition, {
        aggregateId: id,
        storeId,
        actor:
          actor.kind === 'user' ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
        occurredAt,
        data: { domainId: encodeTypeId(ID_PREFIXES.domain, id), hostname },
      });
    };
  return {
    verified: record(domainVerified),
    removed: record(domainRemoved),
    primaryChanged: record(domainPrimaryChanged),
  };
}

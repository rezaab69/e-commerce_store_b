// Domain events go into the outbox in the transaction that caused them (system architecture
// §10.1; engineering standards §4.2), so an event exists exactly when its change was committed.
// The payload is validated against the event's contract here, at the producer, and stored in the
// shape the envelope carries it (API design §11.1). The relay (outbox-relay.ts) publishes it.
import type { EventData, EventDefinition } from '@sb/contracts';
import { invariant, type Uuid } from '@sb/core';
import { outboxEvents } from '@sb/db';

import type { ControlTransaction } from '../database/control-transaction.ts';

/** Who caused an event, as the outbox stores it; the envelope shows the identifier as a TypeID. */
type RecordedActor =
  | { readonly type: 'user' | 'staff' | 'shopper' | 'app'; readonly id: Uuid }
  | { readonly type: 'system'; readonly id: null };

export interface EventOccurrence<E extends EventDefinition> {
  /** The instance of the definition's aggregate, whose events keep their order. */
  readonly aggregateId: Uuid;
  /** The store the event concerns, for tenant-scoped consumers; null for account-level events. */
  readonly storeId: Uuid | null;
  readonly actor: RecordedActor;
  readonly occurredAt: Date;
  readonly data: EventData<E>;
}

/**
 * Writes `event` to the outbox in `transaction`, which is the transaction of the change: a
 * module's own, or the unit of work's (`UnitOfWork.controlTransaction()`).
 *
 * @throws {InvariantError} when the data does not match the definition: a defect in the producer.
 */
export async function recordEvent<E extends EventDefinition>(
  transaction: ControlTransaction,
  definition: E,
  event: EventOccurrence<E>,
): Promise<void> {
  const data = definition.data.safeParse(event.data);
  invariant(
    data.success,
    `The data of ${definition.type} v${String(definition.version)} does not match its contract`,
  );
  await transaction.insert(outboxEvents).values({
    storeId: event.storeId,
    aggregateType: definition.aggregate,
    aggregateId: event.aggregateId,
    type: definition.type,
    version: definition.version,
    payload: data.data,
    actorType: event.actor.type,
    actorId: event.actor.id,
    occurredAt: event.occurredAt,
  });
}

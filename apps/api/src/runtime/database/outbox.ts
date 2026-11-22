// Domain events go into the outbox in the transaction that caused them (system architecture
// §10.1; engineering standards §4.2), so an event exists exactly when its change was committed.
// The relay that publishes them to the `events` queue comes with P1-WP5.
import type { Uuid } from '@sb/core';
import { outboxEvents } from '@sb/db';

import type { ControlTransaction } from './control-transaction.ts';

export interface DomainEvent {
  /** From the event catalog (API design §11.2), for example `store.created`. */
  readonly type: string;
  readonly version: number;
  readonly aggregateType: string;
  readonly aggregateId: Uuid;
  /** The store the event concerns, for tenant-scoped consumers; null for account-level events. */
  readonly storeId: Uuid | null;
  /** Identifiers and a few key fields (system architecture §10.3). */
  readonly payload: Readonly<Record<string, string | number | boolean | null>>;
  readonly occurredAt: Date;
}

export async function recordEvent(
  transaction: ControlTransaction,
  event: DomainEvent,
): Promise<void> {
  await transaction.insert(outboxEvents).values({
    storeId: event.storeId,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    type: event.type,
    version: event.version,
    payload: event.payload,
    occurredAt: event.occurredAt,
  });
}

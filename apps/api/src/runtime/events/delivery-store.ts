// The delivery's database work (system architecture §10.1): whether a subscriber handled an event,
// the event's row in the outbox, and the transaction a handler runs in, which records the event as
// processed first. For an event of a store that transaction is a unit of work of the store.
import { Inject, Injectable } from '@nestjs/common';
import type { Clock, Uuid } from '@sb/core';
import { outboxEvents, processedEvents, type RuntimeDatabase } from '@sb/db';
import { and, eq } from 'drizzle-orm';

import { asControlTransaction, type ControlTransaction } from '../database/control-transaction.ts';
import { UnitOfWork } from '../database/unit-of-work.ts';
import { CLOCK, DATABASE } from '../tokens.ts';
import { eventDeliveryJob, type SubscriberContext } from './subscriber.ts';

export type OutboxRow = typeof outboxEvents.$inferSelect;

export interface DeliveryStore {
  handled(subscriber: string, eventId: string): Promise<boolean>;
  find(eventId: string, occurredAt: Date): Promise<OutboxRow | null>;
  /**
   * Records the event as processed by the subscriber, then runs `work`, in one transaction. False,
   * without running `work`, when the subscriber processed it already. A concurrent delivery of
   * the same event waits on the record until this one commits, then finds it.
   */
  processOnce(
    row: OutboxRow,
    subscriber: string,
    jobId: string,
    work: (context: SubscriberContext) => Promise<void>,
  ): Promise<boolean>;
}

@Injectable()
export class PostgresDeliveryStore implements DeliveryStore {
  readonly #db: RuntimeDatabase;
  readonly #units: UnitOfWork;
  readonly #clock: Clock;

  constructor(
    @Inject(DATABASE) db: RuntimeDatabase,
    @Inject(UnitOfWork) units: UnitOfWork,
    @Inject(CLOCK) clock: Clock,
  ) {
    this.#db = db;
    this.#units = units;
    this.#clock = clock;
  }

  async handled(subscriber: string, eventId: string): Promise<boolean> {
    const rows = await this.#db
      .select({ eventId: processedEvents.eventId })
      .from(processedEvents)
      .where(and(eq(processedEvents.consumer, subscriber), eq(processedEvents.eventId, eventId)))
      .limit(1);
    return rows.length > 0;
  }

  async find(eventId: string, occurredAt: Date): Promise<OutboxRow | null> {
    const [row] = await this.#db
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.id, eventId), eq(outboxEvents.occurredAt, occurredAt)))
      .limit(1);
    return row ?? null;
  }

  processOnce(
    row: OutboxRow,
    subscriber: string,
    jobId: string,
    work: (context: SubscriberContext) => Promise<void>,
  ): Promise<boolean> {
    const once = async (transaction: ControlTransaction): Promise<boolean> => {
      const claimed = await transaction
        .insert(processedEvents)
        .values({ consumer: subscriber, eventId: row.id, processedAt: this.#clock.now() })
        .onConflictDoNothing()
        .returning({ eventId: processedEvents.eventId });
      if (claimed.length === 0) return false;
      await work({ transaction });
      return true;
    };
    if (row.storeId === null) {
      return this.#db.transaction((transaction) => once(asControlTransaction(transaction)));
    }
    return this.#units.run(
      {
        // Verified boundary: the outbox's store_id holds the UUID recordEvent wrote.
        storeId: row.storeId as Uuid,
        actor: { kind: 'job', job: eventDeliveryJob.name, jobId },
      },
      () => {
        const transaction = this.#units.controlTransaction();
        if (transaction === undefined) throw new Error('The unit of work has no transaction');
        return once(transaction);
      },
    );
  }
}

// Publishing the outbox (system architecture §10.1–10.2), in three steps, so that no transaction
// stays open across a call to Valkey (engineering standards §4.2):
//   1. claim: in a transaction, lock unpublished events with FOR UPDATE SKIP LOCKED and set a
//      lease (`claimed_until`) on them; another relay skips them until the lease runs out;
//   2. publish: one delivery job per event and subscriber, with an identifier BullMQ keeps once;
//   3. mark: in a transaction, mark the events published and move each subscriber's stream on.
// A relay that stops between the steps leaves its claim to expire: another publishes the events
// again, the same jobs, which BullMQ keeps once and consumers process once. Only the oldest
// unpublished event of an aggregate can be claimed, so an aggregate's events are published in
// order, and each delivery names the event its subscriber must handle first (`after`).
import type { Clock, Uuid } from '@sb/core';
import { outboxEvents, outboxStreams, type RuntimeDatabase } from '@sb/db';
import type { JobsOptions } from 'bullmq';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { DEFAULT_JOB_OPTIONS } from '../queue/job.ts';
import {
  deliveryJobId,
  eventDeliveryJob,
  type EventSubscriber,
  subscribersOf,
} from './subscriber.ts';

interface ClaimedEvent {
  readonly id: Uuid;
  readonly occurredAt: Date;
  readonly aggregateType: string;
  readonly aggregateId: Uuid;
  readonly type: string;
  readonly version: number;
}

interface Delivery {
  readonly event: ClaimedEvent;
  readonly subscriber: string;
  /** The event of the aggregate the subscriber was published before, which it handles first. */
  readonly after: Uuid | null;
}

export interface Claim {
  readonly events: readonly ClaimedEvent[];
  readonly deliveries: readonly Delivery[];
  /** The lease the claim holds; marking succeeds only while the claim is still this one's. */
  readonly until: Date;
}

/** The part of a BullMQ `Queue` the publisher uses. */
export interface DeliveryQueue {
  addBulk(jobs: { name: string; data: unknown; opts: JobsOptions }[]): Promise<readonly unknown[]>;
}

export interface PublisherOptions {
  readonly batchSize?: number;
  readonly leaseMs?: number;
  /** Overrides of the delivery jobs' options, such as fewer attempts in a test. */
  readonly deliveryOptions?: JobsOptions;
}

interface ClaimRow extends Record<string, unknown> {
  readonly id: string;
  readonly occurred_at: Date | string;
  readonly aggregate_type: string;
  readonly aggregate_id: string;
  readonly type: string;
  readonly version: number;
}

/** Where a subscriber's stream of an aggregate stands: the last event published to it. */
export interface StreamPosition {
  readonly subscriber: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly lastEventId: string;
}

/**
 * One delivery per event and subscriber of its type and version, each naming the event of the same
 * aggregate the subscriber was published before (`after`), if any.
 */
export function planDeliveries(
  events: readonly ClaimedEvent[],
  streams: readonly StreamPosition[],
  subscribers: readonly EventSubscriber[],
): Delivery[] {
  return events.flatMap((event) =>
    subscribersOf(subscribers, event.type, event.version).map((subscriber): Delivery => {
      const stream = streams.find(
        (position) =>
          position.subscriber === subscriber &&
          position.aggregateType === event.aggregateType &&
          position.aggregateId === event.aggregateId,
      );
      // Verified boundary: last_event_id holds an outbox event's UUID.
      return { event, subscriber, after: (stream?.lastEventId as Uuid | undefined) ?? null };
    }),
  );
}

/** The delivery jobs, each under the identifier that BullMQ keeps once. */
export function deliveryJobsOf(
  deliveries: readonly Delivery[],
  overrides: JobsOptions = {},
): { name: string; data: unknown; opts: JobsOptions }[] {
  return deliveries.map(({ event, subscriber, after }) => ({
    name: eventDeliveryJob.name,
    data: eventDeliveryJob.payload.parse({
      eventId: event.id,
      occurredAt: event.occurredAt.toISOString(),
      subscriber,
      after,
    }),
    opts: {
      ...DEFAULT_JOB_OPTIONS,
      ...eventDeliveryJob.options,
      ...overrides,
      jobId: deliveryJobId(subscriber, event.id),
    },
  }));
}

export class OutboxPublisher {
  readonly #db: RuntimeDatabase;
  readonly #queue: DeliveryQueue;
  readonly #subscribers: readonly EventSubscriber[];
  readonly #clock: Clock;
  readonly #batchSize: number;
  readonly #leaseMs: number;
  readonly #deliveryOptions: JobsOptions;

  constructor(
    db: RuntimeDatabase,
    queue: DeliveryQueue,
    subscribers: readonly EventSubscriber[],
    clock: Clock,
    options: PublisherOptions = {},
  ) {
    this.#db = db;
    this.#queue = queue;
    this.#subscribers = subscribers;
    this.#clock = clock;
    this.#batchSize = options.batchSize ?? 100;
    this.#leaseMs = options.leaseMs ?? 30_000;
    this.#deliveryOptions = options.deliveryOptions ?? {};
  }

  /** Claims, publishes and marks one batch; returns how many events it published. */
  async publishBatch(): Promise<number> {
    const claim = await this.claim();
    if (claim.events.length === 0) return 0;
    await this.publish(claim);
    return this.mark(claim);
  }

  /** Step 1: the oldest free events, at most one per aggregate, leased to this relay. */
  async claim(): Promise<Claim> {
    const now = this.#clock.now();
    const until = new Date(now.getTime() + this.#leaseMs);
    return this.#db.transaction(async (transaction) => {
      // The heads are the oldest unpublished event of each aggregate; a head another relay holds
      // keeps its aggregate's later events back. The UPDATE checks the lease again on the row as
      // it is when locked, so two relays never hold the same event.
      const result = await transaction.execute<ClaimRow>(sql`
        WITH heads AS (
          SELECT DISTINCT ON (aggregate_type, aggregate_id) id, occurred_at, claimed_until
            FROM platform.outbox_events
           WHERE published_at IS NULL
           ORDER BY aggregate_type, aggregate_id, occurred_at, id
        ), free AS (
          SELECT o.id, o.occurred_at
            FROM platform.outbox_events o
            JOIN heads h ON h.id = o.id AND h.occurred_at = o.occurred_at
           WHERE h.claimed_until IS NULL OR h.claimed_until < ${now}
           ORDER BY o.occurred_at, o.id
           LIMIT ${this.#batchSize}
             FOR UPDATE OF o SKIP LOCKED
        )
        UPDATE platform.outbox_events t
           SET claimed_until = ${until}
          FROM free f
         WHERE t.id = f.id AND t.occurred_at = f.occurred_at
           AND t.published_at IS NULL
           AND (t.claimed_until IS NULL OR t.claimed_until < ${now})
        RETURNING t.id, t.occurred_at, t.aggregate_type, t.aggregate_id, t.type, t.version`);
      const events = result.rows
        .map((row): ClaimedEvent => ({
          // Verified boundary: the columns of platform.outbox_events.
          id: row.id as Uuid,
          occurredAt: new Date(row.occurred_at),
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id as Uuid,
          type: row.type,
          version: row.version,
        }))
        .sort(
          (a, b) => a.occurredAt.getTime() - b.occurredAt.getTime() || a.id.localeCompare(b.id),
        );
      if (events.length === 0) return { events, deliveries: [], until };
      const streams = await transaction
        .select()
        .from(outboxStreams)
        .where(
          inArray(
            outboxStreams.aggregateId,
            events.map(({ aggregateId }) => aggregateId),
          ),
        );
      return { events, deliveries: planDeliveries(events, streams, this.#subscribers), until };
    });
  }

  /** Step 2: the delivery jobs, outside any transaction. */
  async publish(claim: Claim): Promise<void> {
    if (claim.deliveries.length === 0) return;
    await this.#queue.addBulk(deliveryJobsOf(claim.deliveries, this.#deliveryOptions));
  }

  /**
   * Step 3: marks the events published and records, per subscriber, the last event of each
   * aggregate. An event whose lease ran out and that another relay claimed meanwhile is left to
   * that relay: it published the same jobs. Returns how many events this relay marked.
   */
  async mark(claim: Claim): Promise<number> {
    const now = this.#clock.now();
    return this.#db.transaction(async (transaction) => {
      let marked = 0;
      for (const event of claim.events) {
        const subscribers = claim.deliveries
          .filter((delivery) => delivery.event === event)
          .map(({ subscriber }) => subscriber);
        const updated = await transaction
          .update(outboxEvents)
          .set({ publishedAt: now, publishedTo: subscribers, claimedUntil: null })
          .where(
            and(
              eq(outboxEvents.id, event.id),
              eq(outboxEvents.occurredAt, event.occurredAt),
              eq(outboxEvents.claimedUntil, claim.until),
            ),
          )
          .returning({ id: outboxEvents.id });
        if (updated.length === 0) continue;
        marked += 1;
        if (subscribers.length === 0) continue;
        await transaction
          .insert(outboxStreams)
          .values(
            subscribers.map((subscriber) => ({
              subscriber,
              aggregateType: event.aggregateType,
              aggregateId: event.aggregateId,
              lastEventId: event.id,
              updatedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [
              outboxStreams.subscriber,
              outboxStreams.aggregateType,
              outboxStreams.aggregateId,
            ],
            set: { lastEventId: event.id, updatedAt: now },
          });
      }
      return marked;
    });
  }

  /** How long the oldest unpublished event has waited, in seconds; 0 when none waits. */
  async lagSeconds(): Promise<number> {
    const [row] = await this.#db
      .select({ oldest: sql<Date | string | null>`min(${outboxEvents.occurredAt})` })
      .from(outboxEvents)
      .where(sql`${outboxEvents.publishedAt} is null`);
    if (row?.oldest === null || row?.oldest === undefined) return 0;
    return Math.max(0, (this.#clock.now().getTime() - new Date(row.oldest).getTime()) / 1_000);
  }
}

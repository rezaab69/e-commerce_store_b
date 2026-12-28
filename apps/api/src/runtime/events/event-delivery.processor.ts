// The consumer side of the outbox (system architecture §10.1): one delivery job per event and
// subscriber. A subscriber handles an aggregate's events in order: a delivery whose earlier event
// the subscriber has not handled yet waits for it. Handling is effectively once: the event is
// recorded in `processed_events` in the transaction of the handler's work, so a repeated delivery,
// a retry after a crash, or a delivery published twice finds it there and does nothing.
import { Inject, Injectable } from '@nestjs/common';
import { type EventActorType, eventEnvelopeSchema } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type IdPrefix, type Uuid } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import type { z } from 'zod';

import type { JobContext, JobProcessor } from '../queue/worker-host.ts';
import { EVENT_SUBSCRIBERS } from '../tokens.ts';
import { type DeliveryStore, type OutboxRow, PostgresDeliveryStore } from './delivery-store.ts';
import { checkSubscribers, eventDeliveryJob, type EventSubscriber } from './subscriber.ts';

/** How long a delivery waits before it looks again for the event it must follow. */
const FOLLOW_WAIT_MS = 2_000;

/**
 * How often a delivery waits for the event before it (about five minutes). Then it fails like any
 * other attempt, and after its last one it is a dead letter, as is the event it waited for.
 */
const MAX_FOLLOW_WAITS = 150;

const ACTOR_PREFIXES: Partial<Readonly<Record<EventActorType, IdPrefix>>> = {
  user: ID_PREFIXES.user,
  // Platform staff act with their own accounts.
  staff: ID_PREFIXES.user,
  shopper: ID_PREFIXES.customer,
  // A program with an API token (ADR-026).
  app: ID_PREFIXES.apiToken,
};

/** The envelope of an outbox row, as consumers and (from P8) webhooks receive it. */
export function envelopeOf(row: OutboxRow): unknown {
  // Verified boundary: the outbox's columns hold what recordEvent wrote, UUIDs and an actor type.
  const prefix = ACTOR_PREFIXES[row.actorType as EventActorType];
  return {
    id: encodeTypeId(ID_PREFIXES.event, row.id as Uuid),
    type: row.type,
    version: row.version,
    storeId: row.storeId === null ? null : encodeTypeId(ID_PREFIXES.store, row.storeId as Uuid),
    occurredAt: row.occurredAt.toISOString(),
    actor: {
      type: row.actorType,
      id:
        row.actorId === null || prefix === undefined
          ? null
          : encodeTypeId(prefix, row.actorId as Uuid),
    },
    data: row.payload,
  };
}

@Injectable()
export class EventDeliveryProcessor implements JobProcessor<typeof eventDeliveryJob> {
  readonly job = eventDeliveryJob;
  readonly #subscribers: ReadonlyMap<string, EventSubscriber>;
  readonly #store: DeliveryStore;

  constructor(
    @Inject(EVENT_SUBSCRIBERS) subscribers: readonly EventSubscriber[],
    @Inject(PostgresDeliveryStore) store: DeliveryStore,
  ) {
    checkSubscribers(subscribers);
    this.#subscribers = new Map(subscribers.map((subscriber) => [subscriber.name, subscriber]));
    this.#store = store;
  }

  async process(
    delivery: z.output<typeof eventDeliveryJob.payload>,
    context: JobContext,
  ): Promise<{ readonly handled: boolean }> {
    const subscriber = this.#subscribers.get(delivery.subscriber);
    if (subscriber === undefined) {
      throw new UnrecoverableError(`No subscriber is named ${delivery.subscriber}`);
    }
    if (delivery.after !== null && !(await this.#store.handled(subscriber.name, delivery.after))) {
      if (context.deferrals < MAX_FOLLOW_WAITS) return context.retryLater(FOLLOW_WAIT_MS);
      throw new Error(
        `${subscriber.name} has not handled event ${delivery.after}, which comes first`,
      );
    }
    const row = await this.#store.find(delivery.eventId, new Date(delivery.occurredAt));
    if (row === null) {
      throw new UnrecoverableError(`Event ${delivery.eventId} is not in the outbox`);
    }
    const definition = subscriber.events.find(
      ({ type, version }) => type === row.type && version === row.version,
    );
    if (definition === undefined) {
      throw new UnrecoverableError(
        `${subscriber.name} does not handle ${row.type} v${String(row.version)}`,
      );
    }
    const event = eventEnvelopeSchema(definition).safeParse(envelopeOf(row));
    if (!event.success) {
      throw new UnrecoverableError(`Event ${delivery.eventId} does not match its contract`);
    }
    const handled = await this.#store.processOnce(row, subscriber.name, context.jobId, (work) =>
      subscriber.handle(event.data, work),
    );
    return { handled };
  }
}

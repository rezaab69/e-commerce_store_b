// Event subscribers (system architecture §10.1): a module declares which events it handles, and
// the relay publishes each such event to it as one delivery job on the `events` queue. Handling is
// effectively once: the delivery records the event in `processed_events` in the transaction of
// the handler's work, and a repeat finds it there and does nothing.
import type { EventDefinition, EventEnvelope } from '@sb/contracts';
import { invariant } from '@sb/core';
import { z } from 'zod';

import type { ControlTransaction } from '../database/control-transaction.ts';
import { defineJob } from '../queue/job.ts';

export interface SubscriberContext {
  /**
   * The transaction the delivery is recorded in. For an event of a store the handler runs in a
   * unit of work of that store, whose tenant repositories it may also use.
   */
  readonly transaction: ControlTransaction;
}

export interface EventSubscriber<E extends EventDefinition = EventDefinition> {
  /**
   * `<module>.<purpose>`, such as `search.index_products`; unique, and never renamed: deliveries
   * and the record of processed events are kept under it.
   */
  readonly name: string;
  /** The events, each at the version it understands. */
  readonly events: readonly E[];
  /** Must not call the network inside `context.transaction` (engineering standards §4.2). */
  handle(event: EventEnvelope<E>, context: SubscriberContext): Promise<void>;
}

const SUBSCRIBER_NAME = /^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/;

/** Checks the registry the worker starts with: names well formed and unique. */
export function checkSubscribers(subscribers: readonly EventSubscriber[]): void {
  const names = new Set<string>();
  for (const { name, events } of subscribers) {
    invariant(SUBSCRIBER_NAME.test(name), `Subscriber ${name} must be named <module>.<purpose>`);
    invariant(!names.has(name), `Two subscribers are named ${name}`);
    invariant(events.length > 0, `Subscriber ${name} handles no event`);
    names.add(name);
  }
}

/** The names of the subscribers to an event of `type` at `version`, in registration order. */
export function subscribersOf(
  subscribers: readonly EventSubscriber[],
  type: string,
  version: number,
): string[] {
  return subscribers
    .filter(({ events }) =>
      events.some((event) => event.type === type && event.version === version),
    )
    .map(({ name }) => name);
}

/**
 * One event for one subscriber. `after` is the event of the same aggregate published to the same
 * subscriber before it, which the subscriber must have handled first (system architecture §10.2).
 */
export const eventDeliveryJob = defineJob({
  queue: 'events',
  name: 'events.deliver',
  payload: z.object({
    eventId: z.uuid(),
    occurredAt: z.iso.datetime(),
    subscriber: z.string().min(1),
    after: z.uuid().nullable(),
  }),
  options: { attempts: 8, backoff: { type: 'exponential', delay: 2_000 } },
});

/** BullMQ keeps one job per identifier: a delivery published twice is queued once. */
export function deliveryJobId(subscriber: string, eventId: string): string {
  return `evt-${subscriber}-${eventId}`;
}

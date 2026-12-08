import { storeCreated, storeStatusChanged } from '@sb/contracts';
import { createUuidV7Generator, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { deliveryJobsOf, planDeliveries } from './outbox-publisher.ts';
import type { EventSubscriber } from './subscriber.ts';

const ids = createUuidV7Generator();
const store = ids.next();
const other = ids.next();

function event(type: string, aggregateId: Uuid) {
  return {
    id: ids.next(),
    occurredAt: new Date('2026-12-08T10:00:00.000Z'),
    aggregateType: 'store',
    aggregateId,
    type,
    version: 1,
  };
}

function subscriber(name: string, events: EventSubscriber['events']): EventSubscriber {
  return { name, events, handle: () => Promise.resolve() };
}

const SUBSCRIBERS = [
  subscriber('search.index', [storeCreated, storeStatusChanged]),
  subscriber('mail.welcome', [storeCreated]),
];

describe('planDeliveries', () => {
  it('delivers each event to its subscribers, after the last event of the aggregate each received', () => {
    const created = event('store.created', other);
    const changed = event('store.status_changed', store);
    const previous = ids.next();

    const deliveries = planDeliveries(
      [created, changed],
      [
        {
          subscriber: 'search.index',
          aggregateType: 'store',
          aggregateId: store,
          lastEventId: previous,
        },
        {
          subscriber: 'mail.welcome',
          aggregateType: 'store',
          aggregateId: store,
          lastEventId: ids.next(),
        },
        {
          subscriber: 'search.index',
          aggregateType: 'domain',
          aggregateId: other,
          lastEventId: ids.next(),
        },
      ],
      SUBSCRIBERS,
    );

    expect(
      deliveries.map(({ event: { type }, subscriber: name, after }) => [type, name, after]),
    ).toEqual([
      ['store.created', 'search.index', null],
      ['store.created', 'mail.welcome', null],
      ['store.status_changed', 'search.index', previous],
    ]);
  });

  it('delivers an event nobody subscribes to nowhere', () => {
    expect(planDeliveries([event('order.placed', store)], [], SUBSCRIBERS)).toEqual([]);
  });
});

describe('deliveryJobsOf', () => {
  it('makes one job per delivery, under an identifier BullMQ keeps once', () => {
    const changed = event('store.status_changed', store);
    const after = ids.next();

    const [job] = deliveryJobsOf([{ event: changed, subscriber: 'search.index', after }], {
      attempts: 2,
    });

    expect(job).toEqual({
      name: 'events.deliver',
      data: {
        eventId: changed.id,
        occurredAt: '2026-12-08T10:00:00.000Z',
        subscriber: 'search.index',
        after,
      },
      opts: expect.objectContaining({
        attempts: 2,
        backoff: { type: 'exponential', delay: 2_000 },
        jobId: `evt-search.index-${changed.id}`,
      }) as unknown,
    });
  });
});

import { storeCreated, storeStatusChanged } from '@sb/contracts';
import { InvariantError } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  checkSubscribers,
  deliveryJobId,
  eventDeliveryJob,
  type EventSubscriber,
  subscribersOf,
} from './subscriber.ts';

function subscriber(name: string, events: EventSubscriber['events']): EventSubscriber {
  return { name, events, handle: () => Promise.resolve() };
}

describe('event subscribers', () => {
  it('accepts well-named, unique subscribers that handle something', () => {
    expect(() => {
      checkSubscribers([
        subscriber('search.index_stores', [storeCreated]),
        subscriber('cache.purge', [storeCreated, storeStatusChanged]),
      ]);
    }).not.toThrow();
  });

  it.each([
    [[subscriber('Search', [storeCreated])], 'must be named <module>.<purpose>'],
    [
      [subscriber('search.index', [storeCreated]), subscriber('search.index', [storeCreated])],
      'Two subscribers are named search.index',
    ],
    [[subscriber('search.index', [])], 'handles no event'],
  ])('refuses a registry with a mistake (%#)', (subscribers, message) => {
    expect(() => {
      checkSubscribers(subscribers);
    }).toThrow(InvariantError);
    expect(() => {
      checkSubscribers(subscribers);
    }).toThrow(message);
  });

  it('finds the subscribers of an event at its version, in registration order', () => {
    const registry = [
      subscriber('cache.purge', [storeStatusChanged]),
      subscriber('search.index', [storeCreated, storeStatusChanged]),
      subscriber('mail.welcome', [storeCreated]),
    ];

    expect(subscribersOf(registry, 'store.created', 1)).toEqual(['search.index', 'mail.welcome']);
    expect(subscribersOf(registry, 'store.created', 2)).toEqual([]);
    expect(subscribersOf(registry, 'order.placed', 1)).toEqual([]);
  });

  it('gives each delivery one job identifier per subscriber and event', () => {
    expect(deliveryJobId('search.index', '0190a0c8-0000-7000-8000-000000000001')).toBe(
      'evt-search.index-0190a0c8-0000-7000-8000-000000000001',
    );
    expect(eventDeliveryJob).toMatchObject({ queue: 'events', name: 'events.deliver' });
  });
});

import { type EventEnvelope, storeCreated, storeStatusChanged } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES } from '@sb/core';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import type { JobContext } from '../queue/worker-host.ts';
import type { DeliveryStore, OutboxRow } from './delivery-store.ts';
import { EventDeliveryProcessor } from './event-delivery.processor.ts';
import type { EventSubscriber } from './subscriber.ts';
import { inertTransaction } from '../../test-support/inert-transaction.ts';

const ids = createUuidV7Generator();
const storeUuid = ids.next();
const storeId = encodeTypeId(ID_PREFIXES.store, storeUuid);
const occurredAt = new Date('2026-12-08T10:00:00.000Z');

function row(overrides: Partial<OutboxRow> = {}): OutboxRow {
  return {
    id: ids.next(),
    storeId: storeUuid,
    aggregateType: 'store',
    aggregateId: storeUuid,
    type: 'store.status_changed',
    version: 1,
    payload: { storeId, from: 'trial', to: 'active' },
    actorType: 'system',
    actorId: null,
    occurredAt,
    publishedAt: null,
    claimedUntil: null,
    publishedTo: null,
    ...overrides,
  };
}

/** An outbox and a record of processed events, in memory. */
function memoryStore(rows: OutboxRow[]): DeliveryStore & { readonly processed: Set<string> } {
  const processed = new Set<string>();
  return {
    processed,
    handled: (subscriber, eventId) => Promise.resolve(processed.has(`${subscriber} ${eventId}`)),
    find: (eventId) => Promise.resolve(rows.find(({ id }) => id === eventId) ?? null),
    processOnce: async (event, subscriber, _jobId, work) => {
      const key = `${subscriber} ${event.id}`;
      if (processed.has(key)) return false;
      await work({ transaction: inertTransaction() });
      processed.add(key);
      return true;
    },
  };
}

function recorder(): EventSubscriber & { readonly seen: EventEnvelope[] } {
  const seen: EventEnvelope[] = [];
  return {
    name: 'test.recorder',
    events: [storeStatusChanged],
    seen,
    handle: (event) => {
      seen.push(event);
      return Promise.resolve();
    },
  };
}

function context(deferrals = 0): JobContext & { readonly delays: number[] } {
  const delays: number[] = [];
  return {
    jobId: '7',
    attempt: 1,
    deferrals,
    delays,
    retryLater: (delayMs) => {
      delays.push(delayMs);
      return Promise.reject(new DelayedError());
    },
  };
}

function delivery(event: OutboxRow, after: string | null = null) {
  return {
    eventId: event.id,
    occurredAt: event.occurredAt.toISOString(),
    subscriber: 'test.recorder',
    after,
  };
}

describe('EventDeliveryProcessor', () => {
  it('hands the subscriber the event’s envelope, once however often it is delivered', async () => {
    const event = row();
    const store = memoryStore([event]);
    const subscriber = recorder();
    const processor = new EventDeliveryProcessor([subscriber], store);

    const first = await processor.process(delivery(event), context());
    const again = await processor.process(delivery(event), context());

    expect([first, again]).toEqual([{ handled: true }, { handled: false }]);
    expect(subscriber.seen).toEqual([
      expect.objectContaining({
        id: encodeTypeId(ID_PREFIXES.event, event.id as never),
        type: 'store.status_changed',
        storeId,
        data: { storeId, from: 'trial', to: 'active' },
      }),
    ]);
  });

  it('waits for the event the subscriber must handle first, without spending attempts', async () => {
    const [earlier, later] = [row(), row()];
    const store = memoryStore([earlier, later]);
    const subscriber = recorder();
    const processor = new EventDeliveryProcessor([subscriber], store);
    const waiting = context();

    await expect(processor.process(delivery(later, earlier.id), waiting)).rejects.toThrow(
      DelayedError,
    );
    await expect(processor.process(delivery(later, earlier.id), context(150))).rejects.toThrow(
      `test.recorder has not handled event ${earlier.id}, which comes first`,
    );
    await processor.process(delivery(earlier), context());
    await processor.process(delivery(later, earlier.id), context());

    expect(waiting.delays).toEqual([2_000]);
    expect(subscriber.seen.map(({ id }) => id)).toEqual(
      [earlier, later].map(({ id }) => encodeTypeId(ID_PREFIXES.event, id as never)),
    );
  });

  it.each([
    [
      'an unknown subscriber',
      { subscriber: 'test.nobody' },
      [],
      'No subscriber is named test.nobody',
    ],
    ['an event missing from the outbox', {}, null, 'is not in the outbox'],
    [
      'a type or version the subscriber does not handle',
      {},
      [row({ type: 'store.created' })],
      'test.recorder does not handle store.created v1',
    ],
    [
      'data that breaks the contract',
      {},
      [row({ payload: { storeId: 'not-a-type-id', from: 'trial', to: 'active' } })],
      'does not match its contract',
    ],
  ] as const)('fails at once, without retries, for %s', async (_case, change, rows, message) => {
    const event = rows?.[0] ?? row();
    const processor = new EventDeliveryProcessor(
      [recorder()],
      memoryStore(rows === null ? [] : [...rows]),
    );

    const run = processor.process({ ...delivery(event), ...change }, context());

    await expect(run).rejects.toThrow(UnrecoverableError);
    await expect(run).rejects.toThrow(message);
  });

  it('refuses a registry with two subscribers of one name', () => {
    expect(() => new EventDeliveryProcessor([recorder(), recorder()], memoryStore([]))).toThrow(
      'Two subscribers are named test.recorder',
    );
  });

  it('accepts a subscriber of several events', async () => {
    const event = row({
      type: 'store.created',
      payload: {
        storeId,
        organizationId: encodeTypeId(ID_PREFIXES.organization, ids.next()),
        handle: 'shop',
      },
    });
    const subscriber = { ...recorder(), events: [storeCreated, storeStatusChanged] };

    await expect(
      new EventDeliveryProcessor([subscriber], memoryStore([event])).process(
        delivery(event),
        context(),
      ),
    ).resolves.toEqual({ handled: true });
  });
});

// The outbox, the relay and the subscribers end to end (P1-WP5 Verify), with PostgreSQL and Valkey
// in containers and the worker process's module. Two test subscribers write into a ledger table in
// the transaction of their handling, so the ledger shows how often each handled each event. The
// tests drive the relay's steps themselves, to stop it where a crash would; the worker's own relay
// loop is replaced, so that it does not publish behind their back.
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { storeCreated, storeStatusChanged } from '@sb/contracts';
import {
  createUuidV7Generator,
  encodeTypeId,
  ID_PREFIXES,
  manualClock,
  systemClock,
  type Uuid,
} from '@sb/core';
import type { RuntimeDatabase } from '@sb/db';
import { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { loadApiEnv } from '../../env.ts';
import { PartitionMaintenanceProcessor } from '../../system/partition-maintenance.ts';
import { WorkerModule } from '../../worker.module.ts';
import { asControlTransaction } from '../database/control-transaction.ts';
import { createLogger } from '../logging/logger.ts';
import { DEAD_LETTER_QUEUE, DeadLetterInspector } from '../queue/dead-letters.ts';
import { QUEUE_NAMES, QUEUE_PREFIX, queueConnection } from '../queue/job.ts';
import { DATABASE, EVENT_SUBSCRIBERS } from '../tokens.ts';
import { outboxStatus, republishSince } from './events-command.ts';
import { OutboxPublisher } from './outbox-publisher.ts';
import { OutboxRelay } from './outbox-relay.ts';
import { recordEvent } from './record-event.ts';
import type { EventSubscriber } from './subscriber.ts';

const { database, valkeyUrl } = inject('testServices');
const env = loadApiEnv({
  overrides: {
    APP_ENV: 'test',
    DATABASE_URL: database.runtime,
    SYSTEM_DATABASE_URL: database.system,
    VALKEY_URL: valkeyUrl,
  },
});
const logger = createLogger({
  service: 'worker',
  level: 'silent',
  environment: env.APP_ENV,
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

/** How many times each subscriber's handler is still to fail for an event, after writing. */
const failures = new Map<string, number>();

function ledgerSubscriber(name: string): EventSubscriber {
  return {
    name,
    events: [storeCreated, storeStatusChanged],
    handle: async (event, { transaction }) => {
      await transaction.execute(
        sql`insert into platform.test_ledger (subscriber, event_id, type) values (${name}, ${event.id}, ${event.type})`,
      );
      const left = failures.get(`${name} ${event.id}`) ?? 0;
      if (left > 0) {
        failures.set(`${name} ${event.id}`, left - 1);
        // After its write: the rollback must take the write back.
        throw new Error(`${name} fails on purpose`);
      }
    },
  };
}

const SUBSCRIBERS = [ledgerSubscriber('test.ledger'), ledgerSubscriber('test.copy')];

/** Quick retries, so that a failing consumer reaches the dead-letter queue within the test. */
const QUICK = { attempts: 3, backoff: { type: 'fixed', delay: 200 } } as const;

let worker: INestApplicationContext;
let db: RuntimeDatabase;
let events: Queue;

async function asMigrator(text: string): Promise<void> {
  const client = new pg.Client({ connectionString: database.migrator });
  await client.connect();
  try {
    await client.query(text);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  await asMigrator(`
    create table platform.test_ledger (
      position bigint generated always as identity,
      subscriber text not null,
      event_id text not null,
      type text not null
    );
    grant select, insert on platform.test_ledger to sb_runtime;`);
  // The worker below consumes every queue: jobs that earlier files left in any of them (such as
  // media inspections without their files) would fail here and become dead letters of this test.
  for (const name of [...QUEUE_NAMES, DEAD_LETTER_QUEUE]) {
    const queue = new Queue(name, {
      connection: queueConnection(env, 'sb-test-cleanup'),
      prefix: QUEUE_PREFIX,
    });
    await queue.obliterate({ force: true });
    await queue.close();
  }
  const moduleRef = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(env, logger)],
  })
    .overrideProvider(EVENT_SUBSCRIBERS)
    .useValue(SUBSCRIBERS)
    .overrideProvider(OutboxRelay)
    .useValue({})
    .compile();
  worker = await moduleRef.init();
  db = worker.get<RuntimeDatabase>(DATABASE);
  events = new Queue('events', {
    connection: queueConnection(env, 'sb-test-events'),
    prefix: QUEUE_PREFIX,
  });
});

afterAll(async () => {
  await worker.close();
  await events.close();
  await asMigrator('drop table platform.test_ledger');
});

beforeEach(async () => {
  // Events other tests or files left unpublished would join the batches.
  await db.execute(
    sql`update platform.outbox_events set published_at = now(), published_to = '{}' where published_at is null`,
  );
  failures.clear();
});

const ids = createUuidV7Generator();

/** A store's `store.created` event, recorded in a transaction that commits or not. */
async function storeIsCreated(options: { rollBack?: boolean; storeId?: Uuid } = {}): Promise<{
  readonly storeId: Uuid;
  readonly eventId: string;
}> {
  const storeId = options.storeId ?? ids.next();
  const work = db.transaction(async (transaction) => {
    await recordEvent(asControlTransaction(transaction), storeCreated, {
      aggregateId: storeId,
      storeId,
      actor: { type: 'system', id: null },
      occurredAt: systemClock.now(),
      data: {
        storeId: encodeTypeId(ID_PREFIXES.store, storeId),
        organizationId: encodeTypeId(ID_PREFIXES.organization, ids.next()),
        handle: `shop-${randomUUID().slice(0, 8)}`,
      },
    });
    if (options.rollBack === true) throw new Error('the change fails');
  });
  if (options.rollBack === true) await expect(work).rejects.toThrow('the change fails');
  else await work;
  const { rows } = await db.execute<{ id: string }>(
    sql`select id from platform.outbox_events where aggregate_id = ${storeId} order by occurred_at desc, id desc limit 1`,
  );
  return {
    storeId,
    eventId: rows[0] === undefined ? '' : encodeTypeId(ID_PREFIXES.event, rows[0].id as Uuid),
  };
}

async function statusChanges(storeId: Uuid): Promise<string> {
  await db.transaction((transaction) =>
    recordEvent(asControlTransaction(transaction), storeStatusChanged, {
      aggregateId: storeId,
      storeId,
      actor: { type: 'system', id: null },
      occurredAt: systemClock.now(),
      data: { storeId: encodeTypeId(ID_PREFIXES.store, storeId), from: 'trial', to: 'active' },
    }),
  );
  const { rows } = await db.execute<{ id: string }>(
    sql`select id from platform.outbox_events where aggregate_id = ${storeId} and type = 'store.status_changed'`,
  );
  return encodeTypeId(ID_PREFIXES.event, rows[0]?.id as Uuid);
}

function publisher(options: { clock?: ReturnType<typeof manualClock>; quick?: boolean } = {}) {
  return new OutboxPublisher(db, events, SUBSCRIBERS, options.clock ?? systemClock, {
    ...(options.quick === true ? { deliveryOptions: QUICK } : {}),
  });
}

interface LedgerRow {
  readonly position: string;
  readonly subscriber: string;
  readonly type: string;
}

async function ledgerOf(eventIds: readonly string[]): Promise<LedgerRow[]> {
  const { rows } = await db.execute<LedgerRow & Record<string, unknown>>(
    sql`select position::text, subscriber, type from platform.test_ledger
         where event_id in ${sql.raw(`(${eventIds.map((id) => `'${id}'`).join(', ')})`)}
         order by position`,
  );
  return rows;
}

/** Waits until the ledger holds `count` entries for the events, then a little longer. */
async function ledgerSettles(eventIds: readonly string[], count: number): Promise<LedgerRow[]> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if ((await ledgerOf(eventIds)).length >= count) break;
    await sleep(50);
  }
  // Long enough for a duplicate delivery to show up, if there were one.
  await sleep(300);
  return ledgerOf(eventIds);
}

describe('the outbox to its consumers (P1-WP5 Verify)', () => {
  it('processes a committed event exactly once per consumer', async () => {
    const { eventId, storeId } = await storeIsCreated();

    expect(await publisher().publishBatch()).toBe(1);
    const ledger = await ledgerSettles([eventId], 2);

    expect(ledger.map(({ subscriber }) => subscriber).sort()).toEqual(['test.copy', 'test.ledger']);
    const { rows } = await db.execute<{ published: boolean; published_to: string[] }>(
      sql`select published_at is not null as published, published_to from platform.outbox_events where aggregate_id = ${storeId}`,
    );
    expect(rows).toEqual([{ published: true, published_to: ['test.ledger', 'test.copy'] }]);
  });

  it('never publishes nor processes the event of a rolled-back change', async () => {
    const { storeId, eventId } = await storeIsCreated({ rollBack: true });

    expect(eventId).toBe('');
    expect(await publisher().publishBatch()).toBe(0);
    const { rows } = await db.execute(
      sql`select 1 from platform.outbox_events where aggregate_id = ${storeId}`,
    );
    expect(rows).toEqual([]);
  });

  it('publishes again what a relay claimed before it crashed, once its lease ran out', async () => {
    const clock = manualClock(systemClock.now());
    const { eventId } = await storeIsCreated();
    const crashed = publisher({ clock });

    const claim = await crashed.claim();
    const meanwhile = await publisher({ clock }).publishBatch();
    clock.advance(31_000);
    const later = await publisher({ clock }).publishBatch();
    const ledger = await ledgerSettles([eventId], 2);

    expect(claim.events).toHaveLength(1);
    expect([meanwhile, later]).toEqual([0, 1]);
    expect(ledger).toHaveLength(2);
    // The crashed relay wakes up: its claim is no longer its own, so it marks nothing.
    expect(await crashed.mark(claim)).toBe(0);
  });

  it('processes once an event a relay published twice, having crashed before marking it', async () => {
    const clock = manualClock(systemClock.now());
    const { eventId } = await storeIsCreated();
    const crashed = publisher({ clock });

    const claim = await crashed.claim();
    await crashed.publish(claim);
    await ledgerSettles([eventId], 2);
    clock.advance(31_000);
    const again = await publisher({ clock }).publishBatch();
    // Even a copy under another job identifier, as after BullMQ removed the first job.
    await events.add(
      'events.deliver',
      claim.deliveries.map((delivery) => ({
        eventId: delivery.event.id,
        occurredAt: delivery.event.occurredAt.toISOString(),
        subscriber: delivery.subscriber,
        after: null,
      }))[0],
      { jobId: `copy-${randomUUID()}` },
    );
    const ledger = await ledgerSettles([eventId], 3);

    expect(again).toBe(1);
    expect(ledger.map(({ subscriber }) => subscriber).sort()).toEqual(['test.copy', 'test.ledger']);
  });

  it('retries a consumer that fails, whose failed attempts leave nothing behind', async () => {
    const { eventId } = await storeIsCreated();
    failures.set(`test.ledger ${eventId}`, 2);

    await publisher({ quick: true }).publishBatch();
    const ledger = await ledgerSettles([eventId], 2);

    expect(ledger.map(({ subscriber }) => subscriber).sort()).toEqual(['test.copy', 'test.ledger']);
    expect(failures.get(`test.ledger ${eventId}`)).toBe(0);
  });

  it('keeps the delivery of a consumer that keeps failing as a dead letter, to retry or discard', async () => {
    const { eventId } = await storeIsCreated();
    failures.set(`test.ledger ${eventId}`, 1_000);
    const inspector = new DeadLetterInspector(env);
    try {
      await publisher({ quick: true }).publishBatch();
      let letters = await inspector.list();
      for (let attempt = 0; attempt < 200 && letters.length === 0; attempt += 1) {
        await sleep(50);
        letters = await inspector.list();
      }

      expect(letters).toEqual([
        expect.objectContaining({
          queue: 'events',
          name: 'events.deliver',
          reason: 'test.ledger fails on purpose',
          attemptsMade: 3,
          data: expect.objectContaining({ subscriber: 'test.ledger' }) as unknown,
        }),
      ]);
      expect(await ledgerOf([eventId])).toEqual([
        expect.objectContaining({ subscriber: 'test.copy' }),
      ]);

      failures.delete(`test.ledger ${eventId}`);
      expect(await inspector.retry(letters[0]?.id ?? '')).toBe(true);
      const ledger = await ledgerSettles([eventId], 2);

      expect(ledger.map(({ subscriber }) => subscriber).sort()).toEqual([
        'test.copy',
        'test.ledger',
      ]);
      expect(await inspector.list()).toEqual([]);
      expect(await inspector.discard('events-nothing')).toBe(false);
    } finally {
      await inspector.close();
    }
  });

  it('keeps an aggregate’s events in order for each consumer, even when the first is retried', async () => {
    const { storeId, eventId: first } = await storeIsCreated();
    const second = await statusChanges(storeId);
    failures.set(`test.ledger ${first}`, 1);
    const relay = publisher({ quick: true });

    // Only the oldest unpublished event of an aggregate is published at a time.
    expect(await relay.publishBatch()).toBe(1);
    expect(await relay.publishBatch()).toBe(1);
    const ledger = await ledgerSettles([first, second], 4);

    for (const subscriber of ['test.ledger', 'test.copy']) {
      expect(ledger.filter((row) => row.subscriber === subscriber).map(({ type }) => type)).toEqual(
        ['store.created', 'store.status_changed'],
      );
    }
  });

  it('measures how long the oldest unpublished event has waited', async () => {
    const clock = manualClock(new Date(systemClock.now().getTime() + 5_000));
    await storeIsCreated();
    const relay = publisher({ clock });

    const before = await relay.lagSeconds();
    await relay.publishBatch();

    expect(before).toBeGreaterThanOrEqual(4);
    expect(await relay.lagSeconds()).toBe(0);
  });

  it('reports the outbox for `pnpm events status`', async () => {
    const clock = manualClock(new Date(systemClock.now().getTime() + 10_000));
    await storeIsCreated();
    await storeIsCreated();
    const relay = publisher({ clock });
    const claim = await relay.claim();

    const status = await outboxStatus(db, clock.now());
    await relay.publish(claim);
    await relay.mark(claim);

    expect(status.unpublished).toBe(2);
    expect(status.claimed).toBe(2);
    expect(status.oldestSeconds).toBeGreaterThanOrEqual(9);
    expect(await outboxStatus(db, clock.now())).toEqual({
      unpublished: 0,
      claimed: 0,
      oldestSeconds: 0,
    });
  });

  it('publishes again, in order and once, what Valkey lost with its queues (P7.7.5)', async () => {
    const since = new Date(systemClock.now().getTime() - 1_000);
    const handled = await storeIsCreated();
    await publisher().publishBatch();
    expect(await ledgerSettles([handled.eventId], 2)).toHaveLength(2);
    // Two events of one store go to the queue, which is lost before a worker takes them.
    const { storeId, eventId } = await storeIsCreated();
    const changed = await statusChanges(storeId);
    await events.pause();
    await publisher().publishBatch();
    await publisher().publishBatch();
    await events.obliterate({ force: true });
    await events.resume();

    expect(await republishSince(db, since)).toBe(2);
    await publisher().publishBatch();
    await publisher().publishBatch();

    const rows = await ledgerSettles([eventId, changed], 4);
    for (const subscriber of ['test.ledger', 'test.copy']) {
      expect(rows.filter((row) => row.subscriber === subscriber).map(({ type }) => type)).toEqual([
        'store.created',
        'store.status_changed',
      ]);
    }
    expect(await ledgerOf([handled.eventId])).toHaveLength(2);
    expect(await republishSince(db, since)).toBe(0);
  });

  it('publishes in the worker’s relay loop until it stops', async () => {
    const relay = new OutboxRelay(db, SUBSCRIBERS, env, logger, systemClock);
    const { eventId } = await storeIsCreated();

    relay.onApplicationBootstrap();
    try {
      expect(await ledgerSettles([eventId], 2)).toHaveLength(2);
    } finally {
      await relay.onModuleDestroy();
    }
  });
});

describe('partition maintenance (data model §1.5)', () => {
  it('keeps every partitioned table a year ahead, and adds nothing the next day', async () => {
    const maintenance = worker.get(PartitionMaintenanceProcessor);

    const first = await maintenance.process();
    const second = await maintenance.process();

    expect(first).toEqual([
      { table: 'platform.audit_logs', created: 1 },
      { table: 'platform.outbox_events', created: 1 },
      { table: 'tenant.analytics_events', created: 1 },
      { table: 'tenant.audit_logs', created: 1 },
    ]);
    expect(second.every(({ created }) => created === 0)).toBe(true);
  });
});

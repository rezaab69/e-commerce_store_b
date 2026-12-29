import type { EventEnvelope } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { signatureHeader } from './signature.ts';
import { managerWith, STORE, webhooksTestbed } from '../test-support/testbed.ts';
import { QueueDeliveries } from './queueing.ts';
import { BATCH, ResumeDeliveries, SendDeliveries } from './sending.ts';
import { Webhooks } from './webhooks.ts';

const MANAGER = managerWith('orders:read');
const DAY = 24 * 3_600_000;
const EVENT = {
  id: 'evt_01jd2m4q7r8s9t0v1w2x3y4z5a',
  type: 'order.placed',
  version: 1,
  storeId: 'store_01jcz7k2n4p6q8r0s2t4v6w8xy',
  occurredAt: '2026-12-28T09:59:59.000Z',
  actor: { type: 'system', id: null },
  data: { number: 1042 },
} satisfies EventEnvelope;

let bed: ReturnType<typeof webhooksTestbed>;
let webhooks: Webhooks;
let queue: QueueDeliveries;
let sending: SendDeliveries;
let id: Uuid;
let secret: string;

const now = <T>(fn: () => Promise<T>): Promise<T> => fn();
const run = () => sending.execute(STORE, id, now);
const happens = () => queue.execute(STORE, bed.deps.ids.next(), EVENT);
const webhook = () => {
  const record = bed.webhooks.records.get(id);
  if (record === undefined) throw new Error('no webhook');
  return record;
};

beforeEach(async () => {
  bed = webhooksTestbed();
  webhooks = new Webhooks(bed.deps);
  queue = new QueueDeliveries({
    ...bed.deps,
    isIncluded: () => Promise.resolve(bed.plan.included),
  });
  sending = new SendDeliveries(bed.deps);
  const made = await webhooks.create(STORE, MANAGER, {
    name: 'ERP',
    url: 'https://erp.example.com/hooks',
    topics: ['order.placed'],
  });
  if (!made.ok) throw new Error(made.error.message);
  ({ secret } = made.value);
  ({ id } = made.value.webhook);
});

describe('an event', () => {
  it('becomes a delivery for each webhook that wants it', async () => {
    expect(await happens()).toBe(1);
    expect(await queue.execute(STORE, bed.deps.ids.next(), { ...EVENT, type: 'x.y' })).toBe(0);
    expect(bed.deliveries.records).toMatchObject([
      { topic: 'order.placed', payload: JSON.stringify(EVENT), status: 'queued' },
    ]);
    expect(bed.asked).toEqual([{ webhookId: id, at: undefined }]);
  });

  it('is told to nobody without the plan', async () => {
    bed.plan.included = false;
    expect(await happens()).toBe(0);
  });
});

describe('sending', () => {
  it('signs the body, names the event and writes down that it arrived', async () => {
    await happens();
    expect(await run()).toEqual({ sent: 1, failed: 0, next: null });

    const [delivery] = bed.deliveries.records;
    expect(delivery).toMatchObject({
      status: 'delivered',
      attempts: 1,
      responseStatus: 200,
      failure: null,
      nextAttemptAt: null,
    });
    expect(bed.requests).toMatchObject([
      {
        url: 'https://erp.example.com/hooks',
        body: JSON.stringify(EVENT),
        headers: {
          'SB-Topic': 'order.placed',
          'SB-Signature': signatureHeader([secret], bed.clock.now(), JSON.stringify(EVENT)),
        },
      },
    ]);
    expect(webhook()).toMatchObject({ lastDeliveredAt: bed.clock.now(), sendingUntil: null });
  });

  it('signs with both secrets for a day after a rotation', async () => {
    const rotated = await webhooks.rotateSecret(id, MANAGER);
    const fresh = rotated.ok ? rotated.value.secret : '';
    await happens();
    await run();
    expect(bed.requests[0]?.headers['SB-Signature']).toBe(
      signatureHeader([fresh, secret], bed.clock.now(), JSON.stringify(EVENT)),
    );

    bed.clock.advance(DAY);
    await happens();
    await run();
    expect(bed.requests[1]?.headers['SB-Signature']).toBe(
      signatureHeader([fresh], bed.clock.now(), JSON.stringify(EVENT)),
    );
  });

  it('takes a few at a time and says that there is more', async () => {
    for (let count = 0; count < BATCH + 1; count += 1) await happens();

    expect(await run()).toMatchObject({ sent: BATCH, next: bed.clock.now() });
    expect(await run()).toMatchObject({ sent: 1, next: null });
  });

  it.each([
    [{ status: 500 }, { responseStatus: 500, failure: 'status' }],
    [{ status: 302 }, { responseStatus: 302, failure: 'status' }],
    [{ failure: 'timeout' }, { responseStatus: null, failure: 'timeout' }],
    [{ failure: 'refused' }, { responseStatus: null, failure: 'refused' }],
  ] as const)('tries again after %j', async (answer, expected) => {
    bed.address.answer = () => answer;
    await happens();

    const next = new Date(bed.clock.now().getTime() + 30_000);
    expect(await run()).toEqual({ sent: 0, failed: 1, next });
    expect(bed.deliveries.records).toMatchObject([
      { status: 'queued', attempts: 1, nextAttemptAt: next, ...expected },
    ]);
    expect(webhook().failingSince).toEqual(bed.clock.now());
    // Too early: nothing is sent.
    expect(await run()).toEqual({ sent: 0, failed: 0, next });
  });

  it('forgets the failures once something arrives', async () => {
    bed.address.answer = () => ({ status: 503 });
    await happens();
    await run();
    bed.address.answer = () => ({ status: 200 });
    bed.clock.advance(30_000);

    expect(await run()).toMatchObject({ sent: 1, next: null });
    expect(webhook().failingSince).toBeNull();
    expect(bed.deliveries.records).toMatchObject([{ status: 'delivered', attempts: 2 }]);
  });

  it('gives a delivery up after 48 hours', async () => {
    bed.address.answer = () => ({ status: 500 });
    await happens();
    for (;;) {
      const { next } = await run();
      if (next === null) break;
      bed.clock.advance(next.getTime() - bed.clock.now().getTime());
    }
    expect(bed.deliveries.records).toMatchObject([{ status: 'failed', attempts: 13 }]);
    expect(webhook().disabledReason).toBeNull();
  });

  it('switches the webhook off after seven days without one that arrived, and says so', async () => {
    bed.address.answer = () => ({ status: 500 });
    await happens();
    await run();
    bed.clock.advance(7 * DAY);
    await happens();
    await happens();

    expect(await run()).toMatchObject({ next: null });
    expect(webhook()).toMatchObject({ disabledReason: 'failing' });
    expect(bed.gaveUp).toMatchObject([{ id }]);
    expect(bed.deliveries.records.some(({ status }) => status === 'queued')).toBe(false);
    expect(await happens()).toBe(0);
  });

  it('does not count a test that fails', async () => {
    bed.address.answer = () => ({ status: 500 });
    await webhooks.test(STORE, id);

    expect(await run()).toEqual({ sent: 0, failed: 1, next: null });
    expect(bed.deliveries.records).toMatchObject([{ status: 'failed', attempts: 1 }]);
    expect(webhook().failingSince).toBeNull();
  });

  it('leaves a webhook alone that another worker is sending to, until its lease is over', async () => {
    await happens();
    bed.webhooks.records.set(id, {
      ...webhook(),
      sendingUntil: new Date(bed.clock.now().getTime() + 1_000),
    });
    expect(await run()).toEqual({ sent: 0, failed: 0, next: null });
    bed.clock.advance(1_000);
    expect(await run()).toMatchObject({ sent: 1 });
  });

  it('cancels what failed when the webhook was switched off meanwhile', async () => {
    bed.address.answer = async () => {
      await webhooks.update(id, MANAGER, { enabled: false });
      return { status: 500 };
    };
    await happens();

    expect(await run()).toMatchObject({ next: null });
    expect(bed.deliveries.records).toMatchObject([{ status: 'cancelled', attempts: 1 }]);
    expect(bed.gaveUp).toEqual([]);
  });

  it('ends quietly when the webhook was deleted meanwhile', async () => {
    bed.address.answer = async () => {
      await webhooks.delete(id);
      return { status: 200 };
    };
    await happens();

    expect(await run()).toMatchObject({ next: null });
    expect(await run()).toEqual({ sent: 0, failed: 0, next: null });
  });
});

describe('what was not sent in time', () => {
  it('is asked for again, once for each webhook', async () => {
    const resume = new ResumeDeliveries(bed.deps);
    await happens();
    await happens();
    bed.asked.length = 0;

    expect(await resume.execute()).toBe(0);
    bed.clock.advance(61_000);
    expect(await resume.execute()).toBe(1);
    expect(bed.asked).toEqual([{ webhookId: id, at: undefined }]);
  });
});

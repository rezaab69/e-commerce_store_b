// The parts of webhooks that run in the worker, over memory: the subscriber, the runs and the look
// for late deliveries.
import { WEBHOOK_TOPICS } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, manualClock } from '@sb/core';
import { UnrecoverableError } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { countedUnits, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import { requestSending } from '../infrastructure/webhook-jobs.ts';
import { OWNER } from '../test-support/testbed.ts';
import { ResumeWebhooksProcessor, SendWebhookProcessor } from './webhook.processors.ts';
import { WebhookTopicsSubscriber } from './webhook-topics.subscriber.ts';

const NOW = '2026-12-28T10:00:00.000Z';

function memoryQueue() {
  const jobs: { data: unknown; options: { delay?: number; jobId?: string } }[] = [];
  const queue = {
    name: 'webhooks-out',
    add: (_name: string, data: unknown, options: object) => {
      jobs.push({ data, options });
      return Promise.resolve({ id: String(jobs.length) });
    },
  };
  return { jobs, queue: queue as never };
}

describe('the subscriber of webhook topics (API-005)', () => {
  const seen: unknown[][] = [];
  const subscriber = new WebhookTopicsSubscriber(
    {
      execute: (...each) => {
        seen.push(each);
        return Promise.resolve(1);
      },
    },
    { context: { storeId: STORE } } as never,
  );

  it('hears of every topic, and hands an event over with its identifier', async () => {
    expect(subscriber.events).toHaveLength(WEBHOOK_TOPICS.length);
    const event = { id: encodeTypeId(ID_PREFIXES.event, OWNER), type: 'order.placed' } as never;
    await subscriber.handle(event);
    expect(seen).toEqual([[STORE, OWNER, event]]);
  });

  it('gives up on an event without one', async () => {
    await expect(subscriber.handle({ id: 'nonsense' } as never)).rejects.toThrow(
      UnrecoverableError,
    );
  });
});

describe('a run of deliveries', () => {
  const run = async (next: Date | null) => {
    const { jobs, queue } = memoryQueue();
    const processor = new SendWebhookProcessor(
      { execute: () => Promise.resolve({ next } as never) },
      countedUnits().units,
      queue,
      manualClock(NOW),
    );
    await processor.process({ storeId: STORE, data: { webhookId: OWNER } }, jobContext());
    return jobs;
  };

  it('queues the next one for when it is due, once for each moment', async () => {
    const next = new Date('2026-12-28T10:00:30.000Z');
    const [job] = await run(next);
    expect(job?.data).toEqual({ storeId: STORE, data: { webhookId: OWNER } });
    expect(job?.options).toMatchObject({
      delay: 30_000,
      jobId: `webhook-${OWNER}-${String(next.getTime())}`,
    });
  });

  it('goes on at once when more is due, and stops when nothing waits', async () => {
    const [job] = await run(new Date(NOW));
    expect(job?.options.delay).toBeUndefined();
    expect(job?.options.jobId).toBeUndefined();
    expect(await run(null)).toEqual([]);
  });
});

describe('asking for a run', () => {
  const units = {
    context: { storeId: STORE },
    afterCommit: (task: () => Promise<void>) => task(),
  } as never;

  it('waits for the commit, and survives a queue that cannot be reached', async () => {
    const failures: unknown[] = [];
    const note = (error: unknown) => void failures.push(error);
    const { jobs, queue } = memoryQueue();
    await requestSending(queue, units, manualClock(NOW), note)(OWNER);
    expect(jobs).toHaveLength(1);

    const down = { name: 'webhooks-out', add: () => Promise.reject(new Error('down')) } as never;
    await requestSending(down, units, manualClock(NOW), note)(OWNER);
    expect(failures).toHaveLength(1);
  });

  it('happens for late deliveries too', async () => {
    const processor = new ResumeWebhooksProcessor(
      { execute: () => Promise.resolve(2) },
      { tidy: () => Promise.resolve(0) },
      countedUnits().units,
    );
    expect(await processor.process({ storeId: STORE, data: {} }, jobContext())).toEqual({
      webhooks: 2,
    });
  });
});

import { eventEnvelopeSchema, paymentAuthorized } from '@sb/contracts';
import { appError, encodeTypeId, err, ID_PREFIXES, ok, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { JobQueue } from '../../../runtime/queue/job.ts';
import type { JobContext } from '../../../runtime/queue/worker-host.ts';
import type { CartLocks } from '../../cart/index.ts';
import type { Reconciliation } from '../../payments/index.ts';
import type { CompleteCheckout } from '../application/completing.ts';
import { checkoutSweepScheduleJob, QueuedCheckoutWork } from '../infrastructure/checkout-jobs.ts';
import {
  CheckoutSweepProcessor,
  CheckoutSweepScheduleProcessor,
  SettleCheckoutProcessor,
} from './checkout.processors.ts';
import { PaymentOutcomeSubscriber } from './payment-outcome.subscriber.ts';

const uuid = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;
const STORE = uuid(1);
const CONTEXT = { jobId: 'job' } as JobContext;
const UNITS = { run: <T>(_context: unknown, fn: () => Promise<T>) => fn() } as never;
const NOW = new Date('2026-12-22T10:20:00.000Z');

const AWAY = err(appError('provider_unavailable', 'Away'));
const UNKNOWN = err(appError('not_found', 'Unknown'));

function completion(answers: Record<string, unknown>): CompleteCheckout {
  return {
    settle: (_store: unknown, id: Uuid) => Promise.resolve(answers[id]),
  } as unknown as CompleteCheckout;
}

function recordingQueue() {
  const added: { name: string; data: unknown; jobId: string; delay: number | undefined }[] = [];
  const queue: JobQueue = {
    name: 'payments',
    add: (name, data, options) => {
      added.push({ name, data, jobId: options?.jobId ?? '', delay: options?.delay });
      return Promise.resolve({ id: options?.jobId });
    },
  };
  return { added, queue };
}

describe('settling a payment in the worker (P4.7.3)', () => {
  it('ends with an outcome, or fails to be tried again', async () => {
    const processor = new SettleCheckoutProcessor(
      completion({ [uuid(2)]: ok({ kind: 'pending' }), [uuid(3)]: UNKNOWN, [uuid(4)]: AWAY }),
      UNITS,
    );
    const run = (sessionId: Uuid) =>
      processor.process({ storeId: STORE, data: { sessionId } }, CONTEXT);

    expect(await run(uuid(2))).toEqual({ outcome: 'pending' });
    expect(await run(uuid(3))).toEqual({ outcome: 'not_found' });
    await expect(run(uuid(4))).rejects.toThrow('provider_unavailable');
  });

  it('is asked for by the events of payments, once per event, and at the payment’s end', async () => {
    const { added, queue } = recordingQueue();
    const units = {
      context: { storeId: STORE, actor: { kind: 'system', task: 'test' } },
      afterCommit: (work: () => Promise<void>) => work(),
    } as const;
    const work = new QueuedCheckoutWork(queue, units, () => undefined);
    const session = uuid(2);
    const event = eventEnvelopeSchema(paymentAuthorized).parse({
      id: encodeTypeId(ID_PREFIXES.event, uuid(9)),
      type: paymentAuthorized.type,
      version: 1,
      occurredAt: NOW.toISOString(),
      storeId: encodeTypeId(ID_PREFIXES.store, STORE),
      actor: { type: 'system', id: null },
      data: {
        paymentSessionId: encodeTypeId(ID_PREFIXES.paymentSession, session),
        cartId: encodeTypeId(ID_PREFIXES.cart, uuid(3)),
        mode: 'live',
      },
    });

    await new PaymentOutcomeSubscriber(work).handle(event);
    await work.settleAfter(session, 1_000);

    expect(added).toEqual([
      {
        name: 'payments.settle_checkout',
        data: { storeId: STORE, data: { sessionId: session } },
        jobId: `checkout-settle-${session}-${event.id}`,
        delay: 0,
      },
      expect.objectContaining({ jobId: `checkout-settle-${session}-end`, delay: 1_000 }),
    ]);
  });

  it('reports what could not be queued, and goes on', async () => {
    const failures: unknown[] = [];
    const queue: JobQueue = { name: 'payments', add: () => Promise.reject(new Error('down')) };
    const units = {
      context: { storeId: STORE, actor: { kind: 'system', task: 'test' } },
      afterCommit: (work: () => Promise<void>) => work(),
    } as const;

    await new QueuedCheckoutWork(queue, units, (error) => failures.push(error)).settleNow(
      uuid(2),
      'evt',
    );
    expect(failures).toHaveLength(1);
  });
});

describe('the hourly sweep (P4.7.4; commerce flows §6.2)', () => {
  const locked = (n: number) => ({ cartId: uuid(100 + n), paymentSessionId: uuid(n) });

  function sweep(
    answers: Record<string, unknown>,
    overdue = [locked(2), locked(3), locked(4)],
    reconciled: Partial<Reconciliation> = {},
  ) {
    const released: Uuid[] = [];
    const asked: Date[] = [];
    const locks = {
      overdue: (before: Date) => {
        asked.push(before);
        return Promise.resolve(overdue);
      },
      release: (_store: unknown, cartId: Uuid) => {
        released.push(cartId);
        return Promise.resolve(ok(null));
      },
    } as unknown as CartLocks;
    const processor = new CheckoutSweepProcessor(
      completion(answers),
      {
        run: () => Promise.resolve({ unsettled: [], returned: 0, failures: [], ...reconciled }),
      },
      locks,
      { now: () => NOW },
      UNITS,
    );
    return {
      released,
      asked,
      run: () => processor.process({ storeId: STORE, data: {} }, CONTEXT),
    };
  }

  it('settles every payment that is over, and opens carts whose payment never began', async () => {
    const failed = ok({ kind: 'failed', reason: 'expired' });
    const { asked, released, run } = sweep({
      [uuid(2)]: failed,
      [uuid(3)]: UNKNOWN,
      [uuid(4)]: failed,
    });

    expect(await run()).toEqual({ settled: 3, returned: 0 });
    expect(released).toEqual([uuid(103)]);
    expect(asked[0]?.getTime()).toBe(NOW.getTime() - 5 * 60_000);
  });

  it('fails for the payments it could not settle, after all the others', async () => {
    const failed = ok({ kind: 'failed', reason: 'expired' });
    const { released, run } = sweep({ [uuid(2)]: AWAY, [uuid(3)]: UNKNOWN, [uuid(4)]: failed });

    await expect(run()).rejects.toThrow('provider_unavailable');
    expect(released).toEqual([uuid(103)]);
  });

  it('settles what the provider holds, and fails for what it could not be asked (P4.12.3)', async () => {
    const order = ok({ kind: 'order' });
    const found = sweep({ [uuid(7)]: order }, [], { unsettled: [uuid(7)], returned: 2 });
    expect(await found.run()).toEqual({ settled: 1, returned: 2 });

    const away = sweep({ [uuid(7)]: AWAY, [uuid(8)]: order }, [], {
      unsettled: [uuid(7), uuid(8)],
      failures: ['fake: offline'],
    });
    await expect(away.run()).rejects.toThrow(/fake: offline, ps_.+: provider_unavailable/);
  });

  it('is started for every store, named by the store and the hour', async () => {
    const { added, queue } = recordingQueue();
    const all = Array.from({ length: 501 }, (_, n) => uuid(n));
    const directory = {
      storeIdsAfter: (after: Uuid | null, limit: number) => {
        const from = after === null ? 0 : all.indexOf(after) + 1;
        return Promise.resolve(all.slice(from, from + limit));
      },
    };
    const processor = new CheckoutSweepScheduleProcessor(
      directory,
      { ...queue, name: 'scheduled' },
      { now: () => NOW },
    );

    expect(await processor.process({}, { jobId: 'tick' })).toEqual({ stores: 501 });
    expect(new Set(added.map(({ jobId }) => jobId)).size).toBe(501);
    expect(added[0]?.jobId).toBe(`checkout-sweep-${uuid(0)}-2026-12-22-10`);
    expect(checkoutSweepScheduleJob.schedule).toBe('20 * * * *');
  });
});

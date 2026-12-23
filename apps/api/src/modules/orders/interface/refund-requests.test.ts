import { type EventEnvelope, refundRequested } from '@sb/contracts';
import { appError, type ErrorCode, encodeTypeId, err, ID_PREFIXES, ok, type Uuid } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { MakeRefunds } from '../application/refunding.ts';
import { MakeRefundProcessor, RefundRequestSubscriber } from './refund-requests.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000a2' as Uuid;
const REFUND = '0193a9c4-1a2b-7c3d-8e4f-0000000000a3' as Uuid;

const requested = (refundId: string): EventEnvelope => ({
  id: 'evt_01jd2m4q7r8s9t0v1w2x3y4z5a',
  type: refundRequested.type,
  version: 1,
  storeId: encodeTypeId(ID_PREFIXES.store, STORE),
  occurredAt: '2026-12-23T10:00:00.000Z',
  actor: { type: 'system', id: null },
  data: { orderId: encodeTypeId(ID_PREFIXES.order, ORDER), refundId, test: false },
});

describe('asking for a refund (P4.9.3)', () => {
  const asking = () => {
    const add = vi.fn(() => Promise.resolve({ id: '1' }));
    const store = { storeId: STORE, actor: { kind: 'system' as const, task: 'test' } };
    return {
      add,
      subscriber: new RefundRequestSubscriber({ name: 'payments', add }, { context: store }),
    };
  };

  it('is one job, however often the event is delivered', async () => {
    const { add, subscriber } = asking();

    await subscriber.handle(requested(encodeTypeId(ID_PREFIXES.refund, REFUND)));

    expect(add).toHaveBeenCalledExactlyOnceWith(
      'payments.make_refund',
      { storeId: STORE, data: { orderId: ORDER, refundId: REFUND } },
      expect.objectContaining({ jobId: `refund-${REFUND}` }),
    );
  });
});

describe('the job of a refund (P4.9.3)', () => {
  /** Runs the job once, `deferrals` times put off before; answers how long it waits now. */
  async function run(code: ErrorCode | null, deferrals = 0): Promise<unknown> {
    const make = vi.fn(() =>
      Promise.resolve(code === null ? ok(undefined) : err(appError(code, 'No'))),
    );
    const processor = new MakeRefundProcessor(
      { make } as unknown as MakeRefunds,
      { run: vi.fn() } as unknown as UnitOfWork,
    );
    const waits: number[] = [];
    const done = await processor
      .process(
        { storeId: STORE, data: { orderId: ORDER, refundId: REFUND } },
        {
          jobId: '7',
          attempt: 1,
          deferrals,
          retryLater: (delayMs) => {
            waits.push(delayMs);
            return Promise.reject(new Error('later'));
          },
        },
      )
      .catch((error: unknown) => {
        if (waits.length === 0) throw error;
      });
    expect(make).toHaveBeenCalledExactlyOnceWith(
      { storeId: STORE, actor: { kind: 'job', job: 'payments.make_refund', jobId: '7' } },
      { orderId: ORDER, refundId: REFUND },
    );
    return waits[0] ?? done;
  }

  it('ends with the provider’s answer', async () => {
    expect(await run(null)).toEqual({ refunded: REFUND });
  });

  it('waits longer each time while the provider is away, up to a quarter of an hour', async () => {
    expect(await run('provider_unavailable')).toBe(5_000);
    expect(await run('conflict', 2)).toBe(20_000);
    expect(await run('provider_unavailable', 500)).toBe(900_000);
  });

  it('fails for the operator when the refund cannot be made at all', async () => {
    await expect(run('not_found')).rejects.toThrow('A refund could not be made: not_found');
  });
});

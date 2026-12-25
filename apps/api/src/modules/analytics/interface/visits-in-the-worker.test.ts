import { orderPlaced } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countedUnits, eventOf, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import { CONSENT_CLEANUP_BATCH } from '../application/consent.ts';
import { DAYS_COUNTED } from '../application/counting.ts';
import { ConsentCleanupProcessor } from './consent-cleanup.processor.ts';
import { CountVisitsProcessor } from './count-visits.processor.ts';
import { PurchasesSubscriber } from './purchases.subscriber.ts';

const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000b1' as Uuid;
const JOB = { storeId: STORE, data: {} };

describe('counting a store’s visits (P6.4.2)', () => {
  const count = (timezone: string | null) => {
    const days: unknown[] = [];
    const { state, units } = countedUnits();
    const processor = new CountVisitsProcessor(
      {
        countDay: (...asked) => {
          days.push(asked);
          return Promise.resolve();
        },
      },
      { publicStore: () => Promise.resolve(timezone === null ? null : { timezone }) } as never,
      units,
    );
    return { days, state, result: processor.process(JOB, jobContext()) };
  };

  it('counts each of the last days in a unit of its own, in the store’s time zone', async () => {
    const { days, result, state } = count('Asia/Tehran');

    expect(await result).toEqual({ days: DAYS_COUNTED });
    expect(state.units).toBe(DAYS_COUNTED);
    expect(days).toEqual([
      [0, 'Asia/Tehran'],
      [1, 'Asia/Tehran'],
      [2, 'Asia/Tehran'],
    ]);
  });

  it('counts nothing of a store that is gone', async () => {
    const { days, result } = count(null);

    expect(await result).toEqual({ days: 0 });
    expect(days).toEqual([]);
  });
});

describe('the cleanup of old choices (P6.5.1)', () => {
  it('goes on until a batch is not full', async () => {
    const batches = [CONSENT_CLEANUP_BATCH, 4];
    const { state, units } = countedUnits();
    const processor = new ConsentCleanupProcessor(
      { cleanUp: () => Promise.resolve(batches.shift() ?? 0) },
      units,
    );

    expect(await processor.process(JOB, jobContext())).toEqual({
      deleted: CONSENT_CLEANUP_BATCH + 4,
    });
    expect(state.units).toBe(2);
  });
});

describe('an order as the end of a visit (P6.4.1)', () => {
  const purchases = (placed: object | null) => {
    const recorded: unknown[] = [];
    const subscriber = new PurchasesSubscriber(
      {
        execute: (...asked: unknown[]) => {
          recorded.push(asked);
          return Promise.resolve();
        },
      } as never,
      { placed: () => Promise.resolve(placed) } as never,
    );
    return { recorded, subscriber };
  };
  const placedEvent = (orderId: string) => eventOf(orderPlaced.type, { orderId, test: false });

  it('is recorded from the order itself', async () => {
    const order = { cartId: ORDER };
    const { recorded, subscriber } = purchases(order);
    await subscriber.handle(placedEvent(encodeTypeId(ID_PREFIXES.order, ORDER)));

    expect(recorded).toEqual([[ORDER, order]]);
  });

  it('is nothing when the order is gone', async () => {
    const { recorded, subscriber } = purchases(null);
    await subscriber.handle(placedEvent(encodeTypeId(ID_PREFIXES.order, ORDER)));

    expect(recorded).toEqual([]);
  });

  it('gives up on an identifier of another kind', async () => {
    const wrong = placedEvent(encodeTypeId(ID_PREFIXES.cart, ORDER));

    await expect(purchases(null).subscriber.handle(wrong)).rejects.toThrow();
  });
});

import { paymentActionRequested } from '@sb/contracts';
import { appError, encodeTypeId, err, ID_PREFIXES, ok, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countedUnits, eventOf, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import {
  ActOnPaymentProcessor,
  PaymentActionSubscriber,
  ReviewHeldPaymentsProcessor,
} from './held-payments.ts';

const ORDER = '0193a9c4-1a2b-7c3d-8e4f-0000000000b1' as Uuid;

describe('what staff asked of a held payment (PAY-009)', () => {
  const asked = (orderId: string) => eventOf(paymentActionRequested.type, { orderId, test: false });

  it('is one job, however often the event is delivered', async () => {
    const jobs: unknown[] = [];
    const subscriber = new PaymentActionSubscriber(
      {
        name: 'payments',
        add: (_name, data, options) => {
          jobs.push([data, options?.jobId]);
          return Promise.resolve({ id: '1' });
        },
      },
      countedUnits().units,
    );
    const event = asked(encodeTypeId(ID_PREFIXES.order, ORDER));
    await subscriber.handle(event);
    await subscriber.handle(event);

    const job = [{ storeId: STORE, data: { orderId: ORDER } }, `held-${event.id}`];
    expect(jobs).toEqual([job, job]);
    await expect(subscriber.handle(asked(encodeTypeId(ID_PREFIXES.cart, ORDER)))).rejects.toThrow();
  });

  const act = (code: Parameters<typeof appError>[0] | null, deferrals = 0) =>
    new ActOnPaymentProcessor(
      { act: () => Promise.resolve(code === null ? ok(null) : err(appError(code, 'No'))) },
      countedUnits().units,
    ).process({ storeId: STORE, data: { orderId: ORDER } }, jobContext(deferrals));

  it('is asked of a provider that does not answer until it does, ever more slowly', async () => {
    expect(await act(null)).toEqual({ order: ORDER });
    await expect(act('provider_unavailable')).rejects.toThrow('later: 5000');
    await expect(act('conflict', 2)).rejects.toThrow('later: 20000');
    await expect(act('provider_unavailable', 50)).rejects.toThrow('later: 900000');
  });

  it('fails on any other answer', async () => {
    await expect(act('not_found')).rejects.toThrow('not_found');
  });
});

describe('the hourly look at held payments (P6.7.5)', () => {
  const review = (failures: readonly string[]) =>
    new ReviewHeldPaymentsProcessor(
      { review: () => Promise.resolve({ reminded: 2, failures }) },
      countedUnits().units,
    ).process({ storeId: STORE, data: {} }, jobContext());

  it('says how many it reminded of, and fails when one could not be checked', async () => {
    expect(await review([])).toEqual({ reminded: 2 });
    await expect(review(['#1001'])).rejects.toThrow('#1001');
  });
});

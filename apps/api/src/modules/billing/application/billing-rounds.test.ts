import type { Uuid } from '@sb/core';
import { createUuidV7Generator, manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { BillingRounds } from './billing-rounds.ts';

const ids = createUuidV7Generator();
const clock = manualClock('2027-01-01T09:00:00.000Z');

describe('the rounds of billing (P7.2.5)', () => {
  it('goes on after a store that fails, and reports it', async () => {
    const [broken, fine] = [ids.next(), ids.next()];
    const ticked: Uuid[] = [];
    const failures: Uuid[] = [];
    const rounds = new BillingRounds({
      clock,
      due: {
        subscriptions: () => Promise.resolve([broken, fine]),
        payments: () => Promise.resolve([]),
      },
      billing: {
        tick: (storeId) => {
          if (storeId === broken) return Promise.reject(new Error('down'));
          ticked.push(storeId);
          return Promise.resolve();
        },
        confirm: () => Promise.resolve({ ok: true, value: 'paid' }),
      },
      onFailure: (_error, storeId) => failures.push(storeId),
    });

    expect(await rounds.cycle()).toEqual({ stores: 2 });
    expect(ticked).toEqual([fine]);
    expect(failures).toEqual([broken]);
  });

  it('asks only about payments the browser had time to ask about', async () => {
    const [storeId, invoiceId] = [ids.next(), ids.next()];
    const asked: unknown[] = [];
    const rounds = new BillingRounds({
      clock,
      due: {
        subscriptions: () => Promise.resolve([]),
        payments: (before) => {
          asked.push(before.toISOString());
          return Promise.resolve([{ storeId, invoiceId }]);
        },
      },
      billing: {
        tick: () => Promise.resolve(),
        confirm: (...about) => {
          asked.push(about);
          return Promise.resolve({ ok: true, value: 'paid' });
        },
      },
      onFailure: () => undefined,
    });

    expect(await rounds.payments()).toEqual({ invoices: 1 });
    expect(asked).toEqual(['2027-01-01T08:58:00.000Z', [storeId, invoiceId]]);
  });
});

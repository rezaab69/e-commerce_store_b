import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { BillingRepository, NewSubscription } from './ports.ts';
import { BillingSubscriptions } from './subscriptions.ts';
import { inertTransaction } from '../../../test-support/inert-transaction.ts';

const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const growth = '0193c0a0-0000-7000-8000-0000000000aa' as Uuid;
const transaction = inertTransaction();

function repository(plans: Record<string, Uuid>) {
  const inserted: NewSubscription[] = [];
  const repo: BillingRepository = {
    entitlementsOf: () => Promise.resolve(new Map()),
    subscriptionStatus: () => Promise.resolve('trialing'),
    billingEmail: () => Promise.resolve('ada@example.com'),
    latestPlan: () => Promise.resolve(null),
    latestPlanIn: (_tx, code) =>
      Promise.resolve(plans[code] === undefined ? null : { id: plans[code], entitlements: {} }),
    insertTrial: (_tx, subscription) => {
      inserted.push(subscription);
      return Promise.resolve(true);
    },
  };
  return { repo, inserted };
}

const organization = {
  id: storeA,
  name: 'Northwind',
  email: 'ada@example.com',
  countryCode: 'IR',
};

describe('BillingSubscriptions', () => {
  it('starts a 14-day trial on the latest growth plan (BIL-002)', async () => {
    const { repo, inserted } = repository({ growth });
    const now = new Date('2026-12-08T10:00:00Z');

    await new BillingSubscriptions(repo).startTrial(transaction, {
      storeId: storeA,
      organization,
      now,
    });

    expect(inserted).toEqual([
      {
        storeId: storeA,
        organization,
        planId: growth,
        trialEndsAt: new Date('2026-12-22T10:00:00Z'),
        now,
      },
    ]);
  });

  it('fails loudly when the catalog has no trial plan', async () => {
    const { repo } = repository({});

    await expect(
      new BillingSubscriptions(repo).startTrial(transaction, {
        storeId: storeA,
        organization,
        now: new Date('2026-12-08T10:00:00Z'),
      }),
    ).rejects.toThrow(/no growth plan/);
  });
});

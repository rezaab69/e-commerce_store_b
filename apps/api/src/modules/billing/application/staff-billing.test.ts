import type { EntitlementKey } from '@sb/contracts';
import { createUuidV7Generator } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { inertTransaction } from '../../../test-support/inert-transaction.ts';
import { billingTestbed } from '../test-support/billing-testbed.ts';
import { StaffBilling, type StaffBillingRecords } from './staff-billing.ts';

const ids = createUuidV7Generator();
const DAY = 86_400_000;
const tx = inertTransaction();

function setup() {
  const bed = billingTestbed();
  const overrides = new Map<EntitlementKey, unknown>();
  const grants = new Map<string, number>();
  const records: StaffBillingRecords = {
    currencies: () => Promise.resolve(['IRR']),
    grant: (_tx, { amount, requestId }) => {
      const before = grants.get(requestId);
      if (before !== undefined) return Promise.resolve(before === amount ? false : 'conflict');
      grants.set(requestId, amount);
      return Promise.resolve(true);
    },
    setOverride: (_tx, { key, value }) => {
      overrides.set(key, value);
      return Promise.resolve();
    },
    removeOverride: (_tx, _storeId, key) => Promise.resolve(overrides.delete(key)),
  };
  const staff = new StaffBilling(bed.ledger, records, bed.clock);
  return { ...bed, overrides, staff };
}

describe('more trial (PLT-004)', () => {
  it('adds the days to a trial that runs', async () => {
    const { announced, staff, storeId, subscription } = setup();
    expect(await staff.extendTrial(storeId, 10)).toEqual({
      ok: true,
      value: { trialEndsAt: new Date('2027-01-25T09:00:00.000Z') },
    });
    expect(subscription().status).toBe('trialing');
    expect(announced).toEqual(['growth trialing']);
  });

  it('begins again from now for one that ended, and takes it out of its grace', async () => {
    const { billing, clock, staff, storeId, subscription } = setup();
    clock.advance(16 * DAY);
    await billing.tick(storeId);
    expect(subscription().status).toBe('past_due');

    const extended = await staff.extendTrial(storeId, 5);

    expect(extended).toMatchObject({
      value: { trialEndsAt: new Date(clock.now().getTime() + 5 * DAY) },
    });
    expect(subscription()).toMatchObject({ status: 'trialing', pastDueAt: null });
  });

  it('is not for a store that pays or paid, nor for one that is not there', async () => {
    const { plans, staff, storeId, subscribe } = setup();
    await subscribe(plans.growth.id);
    expect(await staff.extendTrial(storeId, 5)).toMatchObject({ error: { code: 'conflict' } });
    expect(await staff.extendTrial(ids.next(), 5)).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('credit and overrides (PLT-004)', () => {
  it('grants credit once, in a currency the plans have', async () => {
    const { staff } = setup();
    const credit = {
      requestId: ids.next(),
      organizationId: ids.next(),
      amount: 500,
      currencyCode: 'IRR',
      reason: 'An outage',
    };
    expect(await staff.grantCredit(tx, credit)).toEqual({ ok: true, value: true });
    expect(await staff.grantCredit(tx, credit)).toEqual({ ok: true, value: false });
    expect(await staff.grantCredit(tx, { ...credit, amount: 9 })).toMatchObject({
      error: { code: 'conflict' },
    });
    expect(await staff.grantCredit(tx, { ...credit, currencyCode: 'USD' })).toMatchObject({
      error: { code: 'validation_error' },
    });
  });

  it('sets what the vocabulary allows, and takes it away', async () => {
    const { clock, overrides, staff, storeId } = setup();
    const override = {
      storeId,
      key: 'products.max',
      value: 5,
      reason: 'A pilot',
      expiresAt: null,
      staffId: ids.next(),
    };
    expect((await staff.setOverride(tx, override)).ok).toBe(true);
    expect(overrides.get('products.max')).toBe(5);
    for (const wrong of [
      { ...override, key: 'unicorns.max' },
      { ...override, value: 'five' },
      { ...override, expiresAt: clock.now() },
    ]) {
      expect((await staff.setOverride(tx, wrong)).ok).toBe(false);
    }
    expect((await staff.removeOverride(tx, storeId, 'products.max')).ok).toBe(true);
    expect((await staff.removeOverride(tx, storeId, 'products.max')).ok).toBe(false);
    expect((await staff.removeOverride(tx, storeId, 'unicorns.max')).ok).toBe(false);
  });
});

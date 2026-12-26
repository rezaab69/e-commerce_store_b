import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { billingTestbed } from '../test-support/billing-testbed.ts';

const DAY = 24 * 60 * 60 * 1_000;
const date = (text: string) => new Date(`${text}T09:00:00.000Z`);

type Testbed = ReturnType<typeof billingTestbed>;

const openInvoice = (testbed: Testbed) =>
  testbed.invoices.find(({ status }) => status === 'open') ?? null;

/** Opens the bank's page of the invoice that waits, and pays there. */
async function payOpen(testbed: Testbed): Promise<Uuid> {
  const invoice = openInvoice(testbed);
  if (invoice === null) throw new Error('No invoice waits to be paid');
  await testbed.billing.startPayment(testbed.storeId, invoice.id);
  testbed.provider.pay();
  return invoice.id;
}

describe('starting from a trial', () => {
  it('makes an invoice from the end of the trial, and changes the plan only once paid', async () => {
    const testbed = billingTestbed();
    const { billing, plans, storeId } = testbed;

    const chosen = await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });

    expect(chosen.ok && chosen.value.openInvoice).toMatchObject({
      kind: 'start',
      number: 1,
      planName: 'pro',
      subtotalAmount: 900_000,
      dueAmount: 900_000,
      periodStart: date('2027-01-15'),
      periodEnd: date('2027-02-15'),
    });
    expect(testbed.subscription()).toMatchObject({ status: 'trialing', plan: plans.growth });

    const id = await payOpen(testbed);
    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'paid' });

    expect(testbed.subscription()).toMatchObject({
      status: 'active',
      interval: 'month',
      plan: plans.pro,
      periodStart: date('2027-01-15'),
      periodEnd: date('2027-02-15'),
      anchorDay: 15,
    });
    expect(testbed.changed).toEqual([storeId]);
    expect(testbed.audited).toEqual(['billing_invoice.paid']);
  });

  it('starts the period on the day it is paid when the trial is over by then', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.growth.id, interval: 'year' });
    clock.set(new Date(date('2027-01-14').getTime() + 3 * DAY));

    const id = await payOpen(testbed);
    await billing.confirm(storeId, id);

    expect(testbed.subscription()).toMatchObject({
      periodStart: date('2027-01-17'),
      periodEnd: date('2028-01-17'),
    });
    expect(testbed.invoices[0]).toMatchObject({ periodStart: date('2027-01-17') });
  });

  it('replaces a choice that was not paid', async () => {
    const testbed = billingTestbed();
    const { billing, plans, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });
    await billing.choose(storeId, { planId: plans.starter.id, interval: 'year' });

    expect(testbed.invoices.map(({ status, dueAmount }) => [status, dueAmount])).toEqual([
      ['void', 900_000],
      ['open', 3_000_000],
    ]);
  });

  it('refuses a plan that is not on offer', async () => {
    const { billing, storeId } = billingTestbed();

    const chosen = await billing.choose(storeId, { planId: storeId, interval: 'month' });

    expect(chosen.ok ? null : chosen.error.code).toBe('validation_error');
  });
});

describe('changing a paid plan (BIL-003)', () => {
  it('upgrades now for the rest of the period, which stays as it is', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, storeId } = testbed;
    clock.set(date('2027-01-15'));
    await testbed.subscribe(plans.growth.id);
    clock.set(new Date(date('2027-01-15').getTime() + 15.5 * DAY));

    const preview = await billing.preview(storeId, { planId: plans.pro.id, interval: 'month' });
    await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });
    const id = await payOpen(testbed);
    await billing.confirm(storeId, id);

    // Half of the difference of 3,000 rials.
    expect(preview.ok && preview.value).toMatchObject({
      effect: 'on_payment',
      amounts: { due: { amount: 150_000 } },
      exceeded: ['products.max'],
    });
    expect(testbed.invoices.at(-1)).toMatchObject({ kind: 'upgrade', dueAmount: 150_000 });
    expect(testbed.subscription()).toMatchObject({
      plan: plans.pro,
      periodStart: date('2027-01-15'),
      periodEnd: date('2027-02-15'),
    });
  });

  it('keeps a downgrade for the next period, and takes it back', async () => {
    const testbed = billingTestbed();
    const { billing, plans, storeId } = testbed;
    await testbed.subscribe(plans.pro.id);

    const chosen = await billing.choose(storeId, { planId: plans.starter.id, interval: 'month' });
    expect(chosen.ok && chosen.value).toMatchObject({
      openInvoice: null,
      subscription: { plan: plans.pro, next: { plan: plans.starter, interval: 'month' } },
    });

    await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });
    expect(testbed.subscription().next).toBeNull();
  });

  it('starts a year now, less what is left of the month', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, storeId } = testbed;
    clock.set(date('2027-01-15'));
    await testbed.subscribe(plans.growth.id);
    clock.set(new Date(date('2027-01-15').getTime() + 15.5 * DAY));

    await billing.choose(storeId, { planId: plans.growth.id, interval: 'year' });
    const id = await payOpen(testbed);
    await billing.confirm(storeId, id);

    // Ten months, less half of one.
    expect(testbed.invoices.at(-1)).toMatchObject({ kind: 'interval', dueAmount: 5_700_000 });
    expect(testbed.subscription()).toMatchObject({
      interval: 'year',
      periodStart: new Date(date('2027-01-15').getTime() + 15.5 * DAY),
    });
  });
});

describe('renewals', () => {
  async function subscribed() {
    const testbed = billingTestbed();
    testbed.clock.set(date('2027-01-31'));
    await testbed.subscribe(testbed.plans.growth.id);
    return testbed;
  }

  it('makes one invoice a week before the end, for the period after it', async () => {
    const testbed = await subscribed();
    const { billing, clock, storeId } = testbed;
    clock.set(date('2027-02-20'));
    await billing.tick(storeId);
    expect(openInvoice(testbed)).toBeNull();

    clock.set(date('2027-02-21'));
    await billing.tick(storeId);
    await billing.tick(storeId);

    expect(testbed.invoices).toHaveLength(2);
    // Back to the 31st, the day it started.
    expect(openInvoice(testbed)).toMatchObject({
      kind: 'renewal',
      dueAmount: 600_000,
      periodStart: date('2027-02-28'),
      periodEnd: date('2027-03-31'),
      dueAt: date('2027-02-28'),
    });
  });

  it('continues from the end of the period, however early or late it is paid', async () => {
    const testbed = await subscribed();
    const { billing, clock, storeId } = testbed;
    clock.set(date('2027-02-22'));
    await billing.tick(storeId);
    await billing.confirm(storeId, await payOpen(testbed));
    expect(testbed.subscription()).toMatchObject({ periodEnd: date('2027-03-31') });

    clock.set(date('2027-03-31'));
    await billing.tick(storeId);
    expect(testbed.subscription().status).toBe('past_due');
    clock.set(date('2027-04-04'));
    await billing.confirm(storeId, await payOpen(testbed));

    expect(testbed.subscription()).toMatchObject({
      status: 'active',
      periodStart: date('2027-03-31'),
      periodEnd: date('2027-04-30'),
    });
  });

  it('is for the plan chosen for the next period, also when it is chosen late', async () => {
    const testbed = await subscribed();
    const { billing, clock, plans, storeId } = testbed;
    clock.set(date('2027-02-22'));
    await billing.tick(storeId);

    await billing.choose(storeId, { planId: plans.starter.id, interval: 'month' });

    expect(testbed.invoices.map(({ status }) => status)).toEqual(['paid', 'void', 'open']);
    expect(openInvoice(testbed)).toMatchObject({ planName: 'starter', dueAmount: 300_000 });
    await billing.confirm(storeId, await payOpen(testbed));
    expect(testbed.subscription()).toMatchObject({ plan: plans.starter, next: null });
  });

  it('ends a canceled subscription with its period, and resumes one before that', async () => {
    const testbed = await subscribed();
    const { billing, clock, storeId } = testbed;
    clock.set(date('2027-02-22'));
    await billing.tick(storeId);

    await billing.cancel(storeId);
    await billing.tick(storeId);
    expect(openInvoice(testbed)).toBeNull();
    expect(testbed.subscription()).toMatchObject({ status: 'active', cancelAtPeriodEnd: true });

    await billing.resume(storeId);
    expect(openInvoice(testbed)).toMatchObject({ kind: 'renewal' });

    await billing.cancel(storeId);
    clock.set(date('2027-02-28'));
    await billing.tick(storeId);
    expect(testbed.subscription().status).toBe('canceled');
    const again = await billing.resume(storeId);
    expect(again.ok ? null : again.error.code).toBe('conflict');
  });
});

describe('payments', () => {
  async function chosen() {
    const testbed = billingTestbed();
    await testbed.billing.choose(testbed.storeId, {
      planId: testbed.plans.growth.id,
      interval: 'month',
    });
    const id = await payOpen(testbed);
    return { ...testbed, id };
  }

  it('counts one payment once, however often it is asked about', async () => {
    const { billing, changed, id, provider, storeId } = await chosen();

    await billing.confirm(storeId, id);
    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'paid' });

    expect(provider.taken).toBe(1);
    expect(changed).toHaveLength(1);
  });

  it('counts the money once when two requests settle it at the same time', async () => {
    const testbed = await chosen();
    const { billing, changed, credit, id, payments, storeId } = testbed;

    const outcomes = await Promise.all([
      billing.confirm(storeId, id),
      billing.confirm(storeId, id),
    ]);

    expect(outcomes).toEqual([
      { ok: true, value: 'paid' },
      { ok: true, value: 'paid' },
    ]);
    expect(credit).toEqual([]);
    expect(changed).toHaveLength(1);
    expect(payments.map(({ status }) => status)).toEqual(['paid']);
  });

  it('finds out later about money it did not hear was taken', async () => {
    const testbed = await chosen();
    const { billing, id, plans, provider, storeId } = testbed;
    provider.failures.push({ kind: 'unavailable', code: 'timeout', after: true });

    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'pending' });
    // Until it knows, the invoice cannot be replaced.
    const other = await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });
    expect(other.ok ? null : other.error.meta).toMatchObject({ reason: 'payment_under_way' });

    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'paid' });
    expect(provider.taken).toBe(1);
    expect(testbed.subscription().status).toBe('active');
  });

  it('does not take the money for an invoice that was replaced', async () => {
    const testbed = await chosen();
    const { billing, id, plans, provider, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });

    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'failed' });

    expect(provider.taken).toBe(0);
    expect(testbed.subscription().status).toBe('trialing');
  });

  it('takes the money once when it was paid in two windows', async () => {
    const testbed = await chosen();
    const { billing, id, provider, storeId } = testbed;
    provider.failures.push({ kind: 'unavailable', code: 'timeout', after: true });
    await billing.startPayment(storeId, id);
    provider.pay();

    // The newer page is asked first, and what became of its money is not known.
    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'pending' });
    expect(provider.taken).toBe(1);

    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'paid' });
    expect(provider.taken).toBe(1);
    expect(testbed.credit).toEqual([]);
  });

  it('keeps money taken for a withdrawn invoice as credit', async () => {
    const testbed = await chosen();
    const { billing, credit, id, plans, provider, storeId } = testbed;
    provider.payments.set('ref-1', 'taken');
    await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });

    await billing.confirm(storeId, id);

    expect(credit).toEqual([{ amount: 600_000, reason: 'payment_without_invoice' }]);
  });

  it('gives up on a page nobody paid on', async () => {
    const testbed = billingTestbed();
    const { billing, clock, payments, plans, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });
    const id = openInvoice(testbed)?.id ?? storeId;
    await billing.startPayment(storeId, id);

    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'pending' });
    clock.advance(DAY);
    expect(await billing.confirm(storeId, id)).toEqual({ ok: true, value: 'failed' });

    expect(payments.map(({ status }) => status)).toEqual(['failed']);
    expect(openInvoice(testbed)).not.toBeNull();
  });

  it('withdraws an offer that was not paid in time', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });

    clock.advance(14 * DAY);
    await billing.tick(storeId);

    expect(testbed.invoices.map(({ status }) => status)).toEqual(['void']);
  });
});

describe('what is not paid for (BIL-005)', () => {
  it('ends a trial, waits a week, and then ends the subscription', async () => {
    const testbed = billingTestbed();
    const { billing, clock, storeId } = testbed;
    clock.set(date('2027-01-15'));
    await billing.tick(storeId);
    expect(testbed.subscription()).toMatchObject({
      status: 'past_due',
      pastDueAt: date('2027-01-15'),
    });

    clock.set(date('2027-01-21'));
    await billing.tick(storeId);
    expect(testbed.subscription().status).toBe('past_due');
    clock.set(date('2027-01-22'));
    await billing.tick(storeId);

    expect(testbed.subscription().status).toBe('canceled');
    expect(testbed.nextLook()).toBeNull();
    expect(testbed.announced).toEqual(['growth past_due', 'growth canceled']);
  });

  it('withdraws the renewal with the subscription, and paying again starts a new period', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, storeId } = testbed;
    clock.set(date('2027-01-31'));
    await testbed.subscribe(plans.growth.id);
    for (const day of ['2027-02-22', '2027-02-28', '2027-03-07']) {
      clock.set(date(day));
      await billing.tick(storeId);
    }
    expect(testbed.subscription().status).toBe('canceled');
    expect(testbed.invoices.map(({ status }) => status)).toEqual(['paid', 'void']);

    clock.set(date('2027-03-20'));
    await testbed.subscribe(plans.starter.id);

    expect(testbed.subscription()).toMatchObject({
      status: 'active',
      periodStart: date('2027-03-20'),
      pastDueAt: null,
    });
  });

  it('gives the whole grace period, however late the worker noticed', async () => {
    const testbed = billingTestbed();
    const { billing, clock, storeId } = testbed;
    clock.set(date('2027-06-01'));
    await billing.tick(storeId);
    await billing.tick(storeId);
    expect(testbed.subscription().status).toBe('past_due');
    clock.set(date('2027-06-08'));
    await billing.tick(storeId);
    expect(testbed.subscription().status).toBe('canceled');
  });

  it('does not stop a store while the bank is taking its payment', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, provider, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });
    clock.set(date('2027-01-14'));
    await billing.tick(storeId);
    const invoiceId = await payOpen(testbed);
    provider.failures.push({ kind: 'unavailable', code: 'timeout', after: true });
    expect(await billing.confirm(storeId, invoiceId)).toEqual({ ok: true, value: 'pending' });

    clock.set(date('2027-01-15'));
    await billing.tick(storeId);
    clock.set(date('2027-01-22'));
    await billing.tick(storeId);
    expect(testbed.subscription().status).toBe('past_due');

    expect(await billing.confirm(storeId, invoiceId)).toEqual({ ok: true, value: 'paid' });
    expect(testbed.subscription().status).toBe('active');
  });

  it('ends nothing while the platform cannot be paid', async () => {
    const testbed = billingTestbed();
    const { billing, clock, slot, storeId } = testbed;
    slot.set(null);
    clock.set(date('2027-06-01'));
    await billing.tick(storeId);

    expect(testbed.subscription().status).toBe('trialing');
    expect(testbed.reminded).toEqual([]);
    expect(testbed.nextLook()).toEqual(date('2027-06-02'));
  });

  it('sends each reminder once, and only the latest', async () => {
    const testbed = billingTestbed();
    const { billing, clock, plans, storeId } = testbed;
    const look = async (day: string): Promise<void> => {
      clock.set(date(day));
      await billing.tick(storeId);
      await billing.tick(storeId);
    };
    await look('2027-01-11');
    await look('2027-01-12');
    expect(testbed.reminded).toEqual(['trial_ending 2027-01-15']);
    await testbed.subscribe(plans.growth.id);
    await look('2027-02-08');
    await look('2027-02-14');
    await look('2027-02-15');
    await look('2027-02-20');
    await look('2027-02-22');

    expect(testbed.reminded.slice(1)).toEqual([
      'renewal_ready 2027-02-15',
      'renewal_due 2027-02-15',
      'overdue 2027-02-22',
      'last_warning 2027-02-22',
      'stopped 2027-02-22',
    ]);
  });
});

describe('tax and credit (BIL-004)', () => {
  it('adds the tax of the seller’s country, and none for a buyer elsewhere', async () => {
    const testbed = billingTestbed({ taxPercent: '10' });
    const { billing, plans, storeId } = testbed;
    await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });
    expect(openInvoice(testbed)).toMatchObject({
      taxPercent: '10',
      subtotalAmount: 600_000,
      taxAmount: 60_000,
      dueAmount: 660_000,
    });

    await billing.updateDetails(storeId, 1, { countryCode: 'DE' });
    await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });
    expect(openInvoice(testbed)).toMatchObject({ taxPercent: null, taxAmount: 0 });
  });

  it('uses credit first, gives it back with a withdrawn invoice, and needs no bank without a rest', async () => {
    const testbed = billingTestbed();
    const { billing, credit, plans, provider, storeId } = testbed;
    credit.push({ amount: 700_000, reason: 'support' });

    await billing.choose(storeId, { planId: plans.pro.id, interval: 'month' });
    expect(openInvoice(testbed)).toMatchObject({ creditAmount: 700_000, dueAmount: 200_000 });

    const chosen = await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });

    expect(chosen.ok && chosen.value).toMatchObject({
      openInvoice: null,
      credit: { amount: 100_000 },
      subscription: { status: 'active', plan: plans.growth },
    });
    expect(provider.created).toHaveLength(0);
  });
});

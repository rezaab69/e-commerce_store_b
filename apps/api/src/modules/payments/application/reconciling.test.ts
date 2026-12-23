import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type Testbed, testbed } from '../test-support/testbed.ts';
import { SESSION_LIFETIME_MS } from './sessions.ts';

async function started(bed: Testbed) {
  const method =
    [...bed.stored.methods.values()].find(({ provider }) => provider === 'fake') ??
    (await bed.gateway());
  const session = await bed.sessions.start(bed.context, bed.request(method));
  if (!session.ok) throw new Error(session.error.message);
  return { id: session.value.id, ref: session.value.providerRef ?? '' };
}

/** A payment whose page the shopper kept open: the provider still takes it. */
async function paidAfterItsEnd(bed: Testbed) {
  const payment = await started(bed);
  bed.clock.advance(SESSION_LIFETIME_MS + 1);
  await bed.sessions.sync(bed.context, payment.id);
  expect(bed.stored.sessions.get(payment.id)?.status).toBe('expired');
  const atBank = bed.bank.payments.get(payment.ref);
  if (atBank === undefined) throw new Error('Not at the bank');
  atBank.status = 'authorized';
  return payment;
}

describe('reconciling with the provider (P4.12.3; commerce flows §12)', () => {
  it('finds what was paid while the platform still waits, and leaves the rest alone', async () => {
    const bed = testbed();
    const [paid, unpaid, taken] = [await started(bed), await started(bed), await started(bed)];
    bed.bank.pay(paid.ref);
    bed.bank.pay(taken.ref);
    await bed.sessions.sync(bed.context, taken.id);
    await bed.sessions.capture(bed.context, taken.id);

    expect(await bed.reconciliation.run(bed.context)).toEqual({
      unsettled: [paid.id],
      returned: 0,
      failures: [],
    });
    expect(bed.stored.sessions.get(unpaid.id)?.status).toBe('requires_action');
    expect(bed.alerts).toEqual([]);
  });

  it('gives back what was paid after the end, once, and tells the operators', async () => {
    const bed = testbed();
    const late = await paidAfterItsEnd(bed);

    expect(await bed.reconciliation.run(bed.context)).toEqual({
      unsettled: [],
      returned: 1,
      failures: [],
    });
    expect(bed.bank.payments.get(late.ref)?.status).toBe('canceled');
    expect(bed.stored.sessions.get(late.id)?.status).toBe('expired');
    expect(bed.stored.ledger).toMatchObject([
      { kind: 'void', status: 'success', sessionId: late.id, amount: money(2_500, 'EUR') },
    ]);
    expect(bed.alerts).toHaveLength(1);

    // A bank that lists it a while longer changes nothing.
    const atBank = bed.bank.payments.get(late.ref);
    if (atBank !== undefined) atBank.status = 'authorized';
    expect(await bed.reconciliation.run(bed.context)).toMatchObject({ returned: 0, failures: [] });
    expect(bed.stored.ledger).toHaveLength(1);
    expect(bed.alerts).toHaveLength(1);
  });

  it('says so when a payment that had ended was taken after all', async () => {
    const bed = testbed();
    const late = await paidAfterItsEnd(bed);
    bed.bank.beforeAnswer = (call) => {
      const atBank = bed.bank.payments.get(late.ref);
      if (call === 'held' && atBank !== undefined) atBank.status = 'captured';
    };

    const { failures, returned } = await bed.reconciliation.run(bed.context);
    expect(returned).toBe(0);
    expect(failures).toEqual([expect.stringMatching(/^ps_.+: conflict$/)]);
    expect(bed.stored.ledger).toEqual([]);
  });

  it('tries again later when the provider is away, and does not mind a refusal', async () => {
    const bed = testbed();
    await paidAfterItsEnd(bed);
    bed.bank.online = false;

    expect((await bed.reconciliation.run(bed.context)).failures).toEqual(['fake: offline']);
    bed.bank.online = true;
    // The list came, the giving back did not.
    bed.bank.beforeAnswer = (call) => {
      if (call === 'held') bed.bank.lostAnswers = 0;
      if (call === 'cancel') bed.bank.lostAnswers = 1;
    };
    expect((await bed.reconciliation.run(bed.context)).failures).toEqual([
      expect.stringContaining('provider_unavailable'),
    ]);
    expect(bed.stored.ledger).toEqual([]);
  });

  it('does not touch payments of the account that are not the platform’s', async () => {
    const bed = testbed();
    const known = await started(bed);
    const own = bed.bank.payments.get(known.ref);
    if (own === undefined) throw new Error('Not at the bank');
    bed.bank.payments.set('elsewhere', { ...own, ref: 'elsewhere', status: 'authorized' });

    expect(await bed.reconciliation.run(bed.context)).toEqual({
      unsettled: [],
      returned: 0,
      failures: [],
    });
    expect(bed.bank.payments.get('elsewhere')?.status).toBe('authorized');
  });

  it('asks nobody for a store that had no payments lately', async () => {
    const bed = testbed();
    await started(bed);
    bed.clock.advance(4 * 24 * 3_600_000);
    const { calls } = bed.bank;

    await bed.reconciliation.run(bed.context);
    expect(bed.bank.calls).toBe(calls);
  });

  it('measures what became of payments, and how the provider answered', async () => {
    const bed = testbed();
    const { id, ref } = await started(bed);
    bed.bank.pay(ref);
    await bed.sessions.sync(bed.context, id);
    await bed.sessions.capture(bed.context, id);

    expect(bed.measured).toEqual([
      'fake: done',
      'requires_action',
      'fake: done',
      'authorized',
      'fake: done',
      'captured',
    ]);
  });
});

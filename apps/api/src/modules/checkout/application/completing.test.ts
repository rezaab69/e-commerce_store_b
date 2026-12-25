import { appError, err, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { AWAY, BUSY, checkoutTestbed, uuid } from '../test-support/testbed.ts';

const REFUSED = appError('payment_failed', 'No');

/** A cart whose payment the provider has started. */
async function paying(captureMode: 'automatic' | 'manual' = 'automatic') {
  const bed = checkoutTestbed();
  bed.state.settings.captureMode = captureMode;
  const session = await bed.checkout.start(bed.context, bed.request());
  if (!session.ok) throw new Error(session.error.code);
  bed.calls.length = 0;
  const { id } = session.value;
  return { bed, id, settle: () => bed.completion.settle(bed.context, id) };
}

describe('CompleteCheckout (commerce flows §4.1)', () => {
  it('takes the money, then makes the order with everything that belongs to it', async () => {
    const { bed, id, settle } = await paying();
    bed.outcome(id, 'authorized');

    const settled = await settle();

    expect(settled).toMatchObject({ value: { kind: 'order', order: { name: '#1001' } } });
    expect(bed.calls).toEqual([
      'sync',
      'capture',
      'commit, oversell',
      'place paid, 0 oversold',
      'discount to order',
      'complete',
      'draft to order',
    ]);
    // Again, from the other trigger: the same order, and no second capture.
    expect(await settle()).toEqual(settled);
    expect(bed.state.drafts).toHaveLength(1);
    expect(bed.calls.filter((call) => call === 'capture')).toHaveLength(1);
    // Measured once, as the one order it is (P4.12.4).
    expect(bed.state.measured).toEqual([
      { placed: { provider: 'fake', oversold: false, test: true } },
      { completed: 'fake', ms: 0 },
    ]);
  });

  it('sells what was paid for beyond the stock, and says so', async () => {
    const { bed, id, settle } = await paying();
    bed.state.oversold = [uuid(0x21)];
    bed.outcome(id, 'captured');

    await settle();
    expect(bed.calls).toContain('place paid, 1 oversold');
    expect(bed.state.measured[0]).toMatchObject({ placed: { oversold: true } });
    expect(bed.calls).not.toContain('capture');
  });

  it('waits while there is no outcome, or another call finds it', async () => {
    const { bed, settle } = await paying();
    expect(await settle()).toEqual({ ok: true, value: { kind: 'pending' } });

    bed.state.answers.set(
      'sync',
      Array.from({ length: 6 }, () => err(BUSY)),
    );
    expect(await settle()).toEqual({ ok: true, value: { kind: 'pending' } });
    expect(bed.state.waits).toHaveLength(5);
  });

  it.each([
    ['failed', 'released'],
    ['canceled', 'released'],
    ['expired', 'expired'],
  ] as const)('opens the cart again after a payment that %s', async (status, as) => {
    const { bed, id, settle } = await paying();
    bed.outcome(id, status);

    expect(await settle()).toEqual({ ok: true, value: { kind: 'failed', reason: status } });
    expect(bed.calls).toEqual(['sync', `follow ${status}`, `release as ${as}`]);
  });

  it('opens the cart again when the provider refuses to answer or to give the money', async () => {
    const asked = await paying();
    asked.bed.state.answers.set('sync', [err(REFUSED)]);
    expect(await asked.settle()).toMatchObject({ value: { kind: 'failed', reason: 'refused' } });

    const { bed, id, settle } = await paying();
    bed.outcome(id, 'authorized');
    bed.state.answers.set('capture', [err(REFUSED)]);
    expect(await settle()).toMatchObject({ value: { reason: 'capture_failed' } });
    expect(bed.state.drafts).toEqual([]);
  });

  it('holds the money when the store takes it later, and makes the order all the same', async () => {
    const { bed, id, settle } = await paying('manual');
    bed.outcome(id, 'authorized');

    expect(await settle()).toMatchObject({ value: { kind: 'order' } });
    expect(bed.calls).toContain('place held, 0 oversold');
    expect(bed.calls).not.toContain('capture');
    // The order follows its payment from then on, whoever asks.
    expect(await settle()).toMatchObject({ value: { kind: 'order' } });
    bed.outcome(id, 'expired');
    await settle();
    expect(bed.calls.filter((call) => call.startsWith('follow'))).toEqual([
      'follow authorized',
      'follow expired',
    ]);
  });

  it('is tried again later when the provider is away, with the cart still locked', async () => {
    const { bed, id, settle } = await paying();
    bed.state.answers.set('sync', [err(AWAY)]);
    expect(await settle()).toEqual(err(AWAY));
    bed.outcome(id, 'authorized');
    bed.state.answers.set('capture', [err(AWAY)]);
    expect(await settle()).toEqual(err(AWAY));
    expect(bed.state.view.cart.status).toBe('locked');
    bed.state.answers.set(
      'capture',
      Array.from({ length: 6 }, () => err(BUSY)),
    );
    expect(await settle()).toMatchObject({ value: { kind: 'pending' } });
  });

  it('makes no order of money that went back, and opens the cart again', async () => {
    const { bed, id, settle } = await paying();
    bed.outcome(id, 'captured');
    bed.state.returned.add(id);

    expect(await settle()).toEqual({
      ok: true,
      value: { kind: 'failed', reason: 'order_impossible' },
    });
    expect(bed.state.drafts).toHaveLength(0);
    expect(bed.calls).not.toContain('reverse');
    expect(bed.state.alerts).toEqual([]);
  });

  it('gives the money back, and tells the operators, when no cart waits for it', async () => {
    const { bed, id, settle } = await paying();
    bed.outcome(id, 'authorized');
    bed.patchCart({ status: 'active', snapshot: null });

    expect(await settle()).toEqual({
      ok: true,
      value: { kind: 'failed', reason: 'order_impossible' },
    });
    // And the cart, should it still be locked for this payment, opens again.
    expect(bed.calls).toEqual(['sync', 'reverse', 'release as released']);
    expect(bed.state.alerts).toHaveLength(1);
    expect(bed.state.measured).toEqual([{ returned: true }]);
    bed.state.answers.set('reverse', [err(AWAY)]);
    expect(await settle()).toEqual(err(AWAY));
  });

  it('knows no payment it does not have', async () => {
    const { bed } = await paying();
    const nothing: Uuid = uuid(0xffff);

    expect(await bed.completion.settle(bed.context, nothing)).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

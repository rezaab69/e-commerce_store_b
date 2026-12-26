import { appError, err, money, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  AWAY,
  BUSY,
  CARD,
  CASH,
  checkoutTestbed,
  type CheckoutTestbed,
  KEY,
  readyView,
  uuid,
} from '../test-support/testbed.ts';

const SHORT = appError('insufficient_stock', 'Gone');

async function started(bed: CheckoutTestbed): Promise<Uuid> {
  const session = await bed.checkout.start(bed.context, bed.request());
  if (!session.ok) throw new Error(session.error.code);
  return session.value.id;
}

describe('starting a payment (commerce flows §3, §4)', () => {
  it('holds the stock, claims the discount and locks the cart before the provider is asked', async () => {
    const view = readyView(
      {},
      {
        discounts: [
          {
            id: uuid(0xe1),
            code: 'TEN',
            title: '',
            kind: 'percentage',
            refusal: null,
            amount: money(1, 'EUR'),
          },
          {
            id: uuid(0xe2),
            code: null,
            title: 'Sale',
            kind: 'percentage',
            refusal: null,
            amount: money(1, 'EUR'),
          },
          {
            id: null,
            code: 'OLD',
            title: '',
            kind: null,
            refusal: { reason: 'not_found' },
            amount: money(0, 'EUR'),
          },
        ],
      },
    );
    const bed = checkoutTestbed(view);

    await started(bed);

    expect(bed.calls).toEqual([
      'review',
      'hold',
      'claim e1 e2',
      'lock',
      `settle after ${String(30 * 60_000 + 90_000)}`,
      'start',
    ]);
    expect(bed.state.view.cart.snapshot).toMatchObject({
      methodId: CARD.id,
      order: { totals: { total: { amount: 2_490 } } },
    });
  });

  it('answers the same payment for the same method, and gives it up for another', async () => {
    const bed = checkoutTestbed();
    const first = await started(bed);
    expect(await started(bed)).toBe(first);

    const other = { ...CARD, id: uuid(0xa3) };
    bed.state.offered = [CARD, other];
    const second = await bed.checkout.start(bed.context, bed.request({ methodId: other.id }));

    expect(second).toMatchObject({ ok: true });
    expect(second.ok && second.value.id).not.toBe(first);
    expect(bed.calls).toContain('release as released');
  });

  it('starts over once the earlier payment has ended', async () => {
    const bed = checkoutTestbed();
    const first = await started(bed);
    bed.outcome(first, 'failed');

    expect(await started(bed)).not.toBe(first);
  });

  it('locks nothing without stock, without the discount, or with a method not offered', async () => {
    for (const [call, error] of [
      ['hold', SHORT],
      ['claim e1', appError('discount_not_applicable', 'Used up')],
    ] as const) {
      const discounts = [
        {
          id: uuid(0xe1),
          code: 'TEN',
          title: '',
          kind: 'percentage' as const,
          refusal: null,
          amount: money(1, 'EUR'),
        },
      ];
      const bed = checkoutTestbed(readyView({}, { discounts }));
      bed.state.answers.set(call, [err(error)]);

      expect(await bed.checkout.start(bed.context, bed.request())).toEqual(err(error));
      expect(bed.calls).not.toContain('lock');
    }
    const bed = checkoutTestbed();
    for (const methodId of [CASH.id, uuid(0xff)]) {
      expect(await bed.checkout.start(bed.context, bed.request({ methodId }))).toMatchObject({
        error: { issues: [{ path: 'paymentMethodId', code: 'not_offered' }] },
      });
    }
  });

  it('opens the cart again when the provider does not answer', async () => {
    const bed = checkoutTestbed();
    bed.state.answers.set('start', [err(AWAY)]);

    expect(await bed.checkout.start(bed.context, bed.request())).toEqual(err(AWAY));
    expect(bed.state.view.cart.status).toBe('active');
  });

  it('waits for a request that is asking the provider already', async () => {
    const bed = checkoutTestbed();
    bed.state.answers.set('start', [err(BUSY), err(BUSY)]);

    await started(bed);
    expect(bed.state.waits).toHaveLength(2);
  });

  it('gives the payment up when the cart changed while the provider answered', async () => {
    const bed = checkoutTestbed();
    bed.state.whileStarting = () => {
      bed.patchCart({ status: 'active', snapshot: null });
    };

    expect(await bed.checkout.start(bed.context, bed.request())).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'cart_changed' } },
    });
    expect([...bed.state.sessions.values()].map(({ status }) => status)).toEqual(['canceled']);
  });

  it('does not start for a cart that is an order, or whose payment cannot be given up', async () => {
    const completed = checkoutTestbed(readyView({ status: 'completed' }));
    expect(await completed.checkout.start(completed.context, completed.request())).toMatchObject({
      error: { meta: { reason: 'completed' } },
    });
    const bed = checkoutTestbed();
    await started(bed);
    bed.state.answers.set('release as released', [err(AWAY)]);
    const other = { ...CARD, id: uuid(0xa3) };
    bed.state.offered = [other];
    expect(await bed.checkout.start(bed.context, bed.request({ methodId: other.id }))).toEqual(
      err(AWAY),
    );
  });
});

describe('how a cart can be paid (CHK-006)', () => {
  it('is what the store offers, or nothing when it costs nothing', async () => {
    const bed = checkoutTestbed();
    expect(await bed.checkout.methods(bed.context, KEY)).toMatchObject({
      value: { required: true, methods: [{ id: CARD.id }, { id: CASH.id }] },
    });
    const free = checkoutTestbed(readyView({}, { shipping: { kind: 'not_required' } }, 0));
    expect(await free.checkout.methods(free.context, KEY)).toEqual({
      ok: true,
      value: { required: false, methods: [] },
    });
  });
});

describe('orders paid later, or free', () => {
  it('commit the stock or refuse, and answer the same order again', async () => {
    const bed = checkoutTestbed();
    const request = bed.request({ methodId: CASH.id });

    const first = await bed.checkout.completeUnpaid(bed.context, request);

    expect(first).toMatchObject({ ok: true, value: { name: '#1001' } });
    expect(bed.calls).toEqual([
      'review',
      'commit, refuse',
      'place pending, 0 oversold',
      'discount to order',
      'complete',
      'draft to order',
    ]);
    expect(await bed.checkout.completeUnpaid(bed.context, request)).toEqual(first);
    expect(bed.state.drafts).toHaveLength(1);
  });

  it('are paid when they cost nothing', async () => {
    const free = checkoutTestbed(readyView({}, { shipping: { kind: 'not_required' } }, 0));

    await free.checkout.completeUnpaid(free.context, free.request({ methodId: null }));
    expect(free.calls).toContain('place paid, 0 oversold');
  });

  it('are refused for a gateway, without stock, and for a completed cart without an order', async () => {
    const bed = checkoutTestbed();
    expect(await bed.checkout.completeUnpaid(bed.context, bed.request())).toMatchObject({
      error: { code: 'validation_error' },
    });
    bed.state.answers.set('commit, refuse', [err(SHORT)]);
    expect(
      await bed.checkout.completeUnpaid(bed.context, bed.request({ methodId: CASH.id })),
    ).toEqual(err(SHORT));
    bed.patchCart({ status: 'completed' });
    expect(
      await bed.checkout.completeUnpaid(bed.context, bed.request({ methodId: CASH.id })),
    ).toMatchObject({ error: { meta: { reason: 'completed' } } });
  });

  it('give an open payment up first', async () => {
    const bed = checkoutTestbed();
    await started(bed);

    expect(
      await bed.checkout.completeUnpaid(bed.context, bed.request({ methodId: CASH.id })),
    ).toMatchObject({ ok: true });
    expect(bed.calls).toContain('release as released');
  });
});

describe('the shopper’s return', () => {
  const cameBack = (paymentSessionId: Uuid, query = '') => ({
    paymentSessionId,
    returned: new URLSearchParams(query),
  });

  it('gives a payment up that has no outcome, when it says that they did not pay', async () => {
    const bed = checkoutTestbed();
    const id = await started(bed);
    expect(
      await bed.checkout.completePaid(bed.context, KEY, cameBack(id, 'outcome=gave_up')),
    ).toEqual({ ok: true, value: { kind: 'failed', reason: 'canceled' } });
    expect(bed.state.view.cart.status).toBe('active');
  });

  it('is not believed about a payment that was made', async () => {
    const bed = checkoutTestbed();
    const id = await started(bed);
    bed.outcome(id, 'authorized');
    expect(
      await bed.checkout.completePaid(bed.context, KEY, cameBack(id, 'outcome=gave_up')),
    ).toMatchObject({ value: { kind: 'order' } });
  });

  it('settles a payment of their own cart alone', async () => {
    const bed = checkoutTestbed();
    const id = await started(bed);
    expect(await bed.checkout.completePaid(bed.context, KEY, cameBack(id))).toEqual({
      ok: true,
      value: { kind: 'pending' },
    });
    expect(
      await bed.checkout.completePaid(bed.context, { ...KEY, cartId: uuid(0xc2) }, cameBack(id)),
    ).toMatchObject({ error: { code: 'not_found' } });
    bed.state.answers.set('review', [err(appError('not_found', 'No cart'))]);
    expect(await bed.checkout.completePaid(bed.context, KEY, cameBack(id))).toMatchObject({
      ok: false,
    });
  });
});

import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { orderTestbed } from '../test-support/testbed.ts';

const VARIANT = '0193a9c4-1a2b-7c3d-8e4f-000000000021' as Uuid;

describe('placing an order (P4.7.2)', () => {
  it('copies the draft with the amounts the shopper agreed to, and tells what happened', async () => {
    const bed = orderTestbed();
    // The draft waits in the cart as JSON.
    const draft = JSON.parse(JSON.stringify(bed.draft())) as ReturnType<typeof bed.draft>;

    const placed = await bed.place(draft, { paid: true });

    const [whole] = bed.stored;
    expect(whole?.order).toMatchObject({
      id: placed.id,
      number: 1_001,
      name: '#1001',
      currencyCode: 'EUR',
      amounts: {
        subtotal: 3_000,
        discountTotal: 300,
        shippingTotal: 500,
        taxTotal: 608,
        total: 3_808,
      },
      financialStatus: 'paid',
      fulfillmentStatus: 'unfulfilled',
      status: 'open',
      test: true,
    });
    expect(whole?.lines).toMatchObject([
      { position: 0, title: 'Lamp', subtotal: 2_000, discount: 200, tax: 342, total: 2_142 },
      { position: 1, title: 'Mug', subtotal: 1_000, discount: 100, tax: 171, total: 1_071 },
    ]);
    expect(whole?.shipping).toMatchObject({ code: 'std', amount: 500, tax: 95 });
    expect(whole?.taxes.map(({ amount, lineId }) => [amount, lineId !== null])).toEqual([
      [342, true],
      [171, true],
      [95, false],
    ]);
    expect(whole?.taxes[0]).toMatchObject({ countryCode: 'DE', regionCode: null });
    expect(whole?.discounts).toMatchObject([{ code: 'TEN', target: 'order', amount: 300 }]);
    expect(bed.events).toEqual(['placed', 'paid']);
    expect(bed.timeline.map(({ type }) => type)).toEqual(['placed', 'paid']);
  });

  it('waits for its payment, and names what was sold beyond the stock', async () => {
    const bed = orderTestbed();

    await bed.place(bed.draft(), { oversold: [VARIANT] });

    expect(bed.stored[0]?.order.financialStatus).toBe('pending');
    expect(bed.events).toEqual(['placed']);
    expect(bed.timeline).toMatchObject([
      { type: 'placed' },
      { type: 'oversold', data: { variantIds: [expect.stringMatching(/^var_/)] } },
    ]);
  });

  it('needs no delivery when nothing ships', async () => {
    const bed = orderTestbed();
    const draft = bed.draft();
    await bed.place({
      ...draft,
      shippingAddress: null,
      taxedAt: null,
      lines: draft.lines.map((line) => ({ ...line, requiresShipping: false })),
      totals: { ...draft.totals, shipping: null },
    });

    expect(bed.stored[0]).toMatchObject({
      order: { fulfillmentStatus: 'not_required' },
      shipping: null,
    });
    expect(bed.stored[0]?.taxes[0]?.countryCode).toBeNull();
  });

  it('is found by its cart and by its token', async () => {
    const bed = orderTestbed();
    const draft = bed.draft();
    expect(await bed.orders.ofCart(draft.cartId)).toBeNull();
    const placed = await bed.place(draft);

    expect(await bed.orders.ofCart(draft.cartId)).toEqual(placed);
    expect(await bed.orders.byToken(placed.statusToken)).toMatchObject({
      value: { order: { id: placed.id } },
    });
    expect(await bed.orders.byToken('another')).toMatchObject({ error: { code: 'not_found' } });
  });
});

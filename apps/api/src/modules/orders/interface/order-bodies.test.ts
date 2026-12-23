import { StorefrontOrder } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { orderTestbed } from '../test-support/testbed.ts';
import { orderBody, orderImageIds, percentOf } from './order-bodies.ts';

describe('an order as its shopper sees it (P4.7.6)', () => {
  it('matches its contract, adds each rate’s tax up, and shows no secret', async () => {
    const bed = orderTestbed();
    const { statusToken, id } = await bed.place(bed.draft(), { paid: true });
    const order = await bed.orders.byToken(statusToken);
    if (!order.ok) throw new Error('Not found');

    const body = orderBody(order.value, new Map());

    expect(StorefrontOrder.parse(body)).toEqual(body);
    // 19% of two lines of 20.00 and 10.00, less 10%, and of shipping of 5.00.
    expect(body.taxes).toEqual([
      { title: 'MwSt', rate: '19', amount: { amount: 608, currency: 'EUR' } },
    ]);
    expect(body).toMatchObject({
      name: '#1001',
      financialStatus: 'paid',
      shipping: { title: 'Standard', amount: { amount: 500 } },
      discounts: [{ code: 'TEN', amount: { amount: 300 } }],
      totals: { total: { amount: 3_808 } },
      payment: { name: 'Card' },
    });
    expect(orderImageIds(order.value)).toEqual([bed.image]);
    expect(JSON.stringify(body)).not.toContain(id);
    expect(JSON.stringify(body)).not.toContain(order.value.order.statusTokenHash);
  });

  it('writes a rate as people do', () => {
    expect(['0.190000', '0.072500', '0.200000', '1.000000', '0', '0.005'].map(percentOf)).toEqual([
      '19',
      '7.25',
      '20',
      '100',
      '0',
      '0.5',
    ]);
  });
});

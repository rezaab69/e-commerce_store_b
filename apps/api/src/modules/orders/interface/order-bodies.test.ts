import { Order, OrderEvent, StorefrontOrder } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { orderTestbed, STAFF } from '../test-support/testbed.ts';
import {
  orderBody,
  orderEventBody,
  orderImageIds,
  percentOf,
  storefrontOrderBody,
} from './order-bodies.ts';

describe('an order as its shopper sees it (P4.7.6)', () => {
  it('matches its contract, adds each rate’s tax up, and shows no secret', async () => {
    const bed = orderTestbed();
    const { statusToken, id } = await bed.place(bed.draft(), { paid: true });
    const order = await bed.orders.byToken(statusToken);
    if (!order.ok) throw new Error('Not found');

    const body = storefrontOrderBody(order.value, new Map());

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
});

describe('an order as its merchant sees it (P4.8.4)', () => {
  it('matches its contract, with whose it is, its payments and what can be done', async () => {
    const bed = orderTestbed();
    const { id } = await bed.place(bed.draft());
    const paid = await bed.managed.markPaid(id, STAFF);
    if (!paid.ok) throw new Error('Not paid');

    const body = orderBody(paid.value, new Map());

    expect(Order.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      name: '#1001',
      financialStatus: 'paid',
      totals: { total: { amount: 3_808 }, refunded: { amount: 0 } },
      transactions: [{ kind: 'sale', amount: { amount: 3_808 }, providerRef: '' }],
      actions: ['cancel', 'archive', 'fulfill', 'refund'],
      version: 2,
    });
    // Each line's own tax; shipping's is the rest of the order's (TAX-003).
    expect(body.lines.map(({ taxes }) => taxes)).toEqual([
      [{ title: 'MwSt', rate: '19', amount: { amount: 342, currency: 'EUR' } }],
      [{ title: 'MwSt', rate: '19', amount: { amount: 171, currency: 'EUR' } }],
    ]);
    expect(body.taxes).toMatchObject([{ amount: { amount: 608 } }]);
  });

  it('matches both contracts with what was sent and given back, and keeps staff’s words', async () => {
    const bed = orderTestbed();
    const { id, statusToken } = await bed.place(bed.draft(), { paid: true });
    const lineId = bed.stored[0]?.lines[0]?.id;
    if (lineId === undefined) throw new Error('No line');
    const tracking = { trackingCompany: 'DHL', trackingNumber: '1Z', trackingUrl: '' };
    await bed.sending.fulfill(id, { ...tracking, lines: [{ lineId, quantity: 1 }] }, STAFF);
    const refunded = await bed.refunds.request(
      id,
      {
        lines: [{ lineId, quantity: 1, restock: true }],
        shippingAmount: 0,
        amount: 2_000,
        method: 'manual',
        reason: 'damaged',
        note: 'Broken on arrival',
      },
      STAFF,
    );
    const shopper = await bed.orders.byToken(statusToken);
    if (!refunded.ok || !shopper.ok) throw new Error('Not refunded');

    const body = orderBody(refunded.value, new Map());
    const page = storefrontOrderBody(shopper.value, new Map());

    expect(Order.parse(body)).toEqual(body);
    expect(StorefrontOrder.parse(page)).toEqual(page);
    expect(page).toMatchObject({
      totals: { refunded: { amount: 2_000 } },
      fulfillments: [{ ...tracking, lines: [{ title: 'Lamp', quantity: 1 }] }],
    });
    expect(JSON.stringify(page)).not.toContain('Broken on arrival');
  });

  it('tells the timeline with the names of staff, and of nobody else', () => {
    const entry = {
      id: '0193a9c4-1a2b-7c3d-8e4f-0000000000e1' as Uuid,
      type: 'cancelled' as const,
      message: 'Called us',
      data: { reason: 'fraud' as const, restocked: false },
      actor: STAFF,
      createdAt: new Date('2026-12-22T10:00:00.000Z'),
    };
    const names = new Map(STAFF.id === null ? [] : [[STAFF.id, { name: 'Grace' }]]);

    const body = orderEventBody(entry, names);

    expect(OrderEvent.parse(body)).toEqual(body);
    expect(body.actor).toEqual({ type: 'user', name: 'Grace' });
    expect(
      orderEventBody({ ...entry, actor: { type: 'system', id: null } }, names).actor.name,
    ).toBeNull();
    expect(body.data.disputeStatus).toBeNull();
  });

  it('tells in the timeline how a dispute stands (PAY-010)', () => {
    const amount = { amount: 2_000, currency: 'EUR' as const };
    const body = orderEventBody(
      {
        id: '0193a9c4-1a2b-7c3d-8e4f-0000000000e2' as Uuid,
        type: 'dispute_changed',
        message: null,
        data: { disputeStatus: 'won', amount },
        actor: { type: 'system', id: null },
        createdAt: new Date('2026-12-22T10:00:00.000Z'),
      },
      new Map(),
    );

    expect(OrderEvent.parse(body)).toEqual(body);
    expect(body.data).toEqual({ disputeStatus: 'won', amount });
  });
});

describe('the rates of an order', () => {
  it('are written as people do', () => {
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

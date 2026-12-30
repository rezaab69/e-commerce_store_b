import { describe, expect, it } from 'vitest';

import {
  cancelOrder,
  createOrderComment,
  fulfillOrder,
  listOrders,
  listOwnOrders,
  Order,
  ORDER_ROUTES,
  OwnOrder,
  recordOrderDispute,
  refundOrder,
  updateOrder,
  updateOrderDispute,
} from './orders.ts';

describe('the orders contracts (P4-WP8)', () => {
  it('let staff read with one permission and act with another, on the record', () => {
    for (const route of ORDER_ROUTES) {
      const act = route.path.includes('/refunds')
        ? 'orders:refund'
        : route.path.includes('/fulfillments')
          ? 'orders:fulfill'
          : 'orders:write';
      expect(route.permission).toBe(route.method === 'GET' ? 'orders:read' : act);
      expect('audit' in route).toBe(route.method !== 'GET' && !('changesNothing' in route));
    }
  });

  it('ask for an idempotency key on every action on an order (API design §6.2)', () => {
    const actions = ORDER_ROUTES.filter(({ path }) =>
      /\/(?:cancel|archive|unarchive|mark-paid|refunds)$/.test(path),
    );
    expect(actions).toHaveLength(5);
    for (const route of actions) expect(route).toMatchObject({ idempotency: 'required' });
  });

  it('list the newest first, by range, status and tag, and refuse what they do not know', () => {
    expect(listOrders.query.parse({})).toEqual({
      limit: 25,
      sort: { field: 'placedAt', direction: 'desc' },
    });
    const query = {
      status: 'open',
      financialStatus: 'paid',
      tag: ' vip ',
      'placedAt[gte]': '2026-12-01T00:00:00+01:00',
    };
    expect(listOrders.query.parse(query)).toMatchObject({ ...query, tag: 'vip' });
    expect(listOrders.query.safeParse({ status: 'lost' }).success).toBe(false);
    expect(listOrders.query.safeParse({ 'placedAt[gte]': 'yesterday' }).success).toBe(false);
  });

  it('cancel only with a reason and a choice about the stock', () => {
    expect(cancelOrder.body.parse({ reason: 'fraud', restock: false })).toEqual({
      reason: 'fraud',
      restock: false,
      note: '',
    });
    expect(cancelOrder.body.safeParse({ reason: 'fraud' }).success).toBe(false);
    expect(cancelOrder.body.safeParse({ reason: 'bored', restock: true }).success).toBe(false);
  });

  it('send and refund each line once, with tracking a browser may open', () => {
    const line = { lineId: 'ol_01kdc4v8xqf1ybw3w5r5r6v7a8', quantity: 1 };
    const tracked = (trackingUrl: string) =>
      fulfillOrder.body.safeParse({ lines: [line], trackingUrl }).success;

    expect(fulfillOrder.body.parse({ lines: [line], trackingNumber: ' 1Z ' })).toEqual({
      lines: [line],
      trackingCompany: '',
      trackingNumber: '1Z',
      trackingUrl: '',
    });
    expect(fulfillOrder.body.safeParse({ lines: [] }).success).toBe(false);
    expect(fulfillOrder.body.safeParse({ lines: [line, line] }).success).toBe(false);
    expect(tracked('https://post.example/track?id=1Z')).toBe(true);
    for (const url of ['javascript:alert(1)', 'data:text/html,x', '//post.example', 'post']) {
      expect(tracked(url), url).toBe(false);
    }
  });

  it('refund only an amount, for a reason, with a choice of who pays it back', () => {
    const body = { amount: { amount: 100 }, method: 'manual', reason: 'damaged' };
    expect(refundOrder.body.parse(body)).toEqual({
      ...body,
      lines: [],
      shippingAmount: { amount: 0 },
      note: '',
    });
    expect(refundOrder.body.safeParse({ ...body, amount: { amount: -1 } }).success).toBe(false);
    expect(refundOrder.body.safeParse({ ...body, method: 'cash' }).success).toBe(false);
  });

  it('take each tag once, whatever its case, and a note with words in it', () => {
    expect(updateOrder.body.safeParse({ tags: ['VIP', 'vip'] }).success).toBe(false);
    expect(updateOrder.body.parse({ tags: [' gift '] })).toEqual({ tags: ['gift'] });
    expect(createOrderComment.body.safeParse({ message: '   ' }).success).toBe(false);
  });

  it('record a dispute that waits for an answer, and change at least one thing of it', () => {
    const dispute = { reason: 'not_received', amount: { amount: 2_000 } };
    expect(recordOrderDispute.body.parse(dispute)).toEqual({
      ...dispute,
      status: 'needs_response',
      respondBy: null,
    });
    expect(updateOrderDispute.body.parse({ status: 'won' })).toEqual({ status: 'won' });
    expect(updateOrderDispute.body.parse({ respondBy: null })).toEqual({ respondBy: null });
    expect(updateOrderDispute.body.safeParse({}).success).toBe(false);
  });

  it('show a shopper their own orders, without what staff say of them', () => {
    expect(listOwnOrders).toMatchObject({ customerToken: true });
    expect(listOwnOrders).not.toHaveProperty('cacheable');
    expect(Object.keys(OwnOrder.shape)).not.toContain('tags');
    // The token of the status page is the shopper's.
    expect(Object.keys(Order.shape)).not.toContain('statusToken');
  });
});

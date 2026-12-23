import { describe, expect, it } from 'vitest';

import {
  cancelOrder,
  createOrderComment,
  listOrders,
  listOwnOrders,
  Order,
  ORDER_ROUTES,
  OwnOrder,
  updateOrder,
} from './orders.ts';

describe('the orders contracts (P4-WP8)', () => {
  it('let staff read with one permission and act with another, on the record', () => {
    for (const route of ORDER_ROUTES) {
      expect(route.permission).toBe(route.method === 'GET' ? 'orders:read' : 'orders:write');
      expect('audit' in route).toBe(route.method !== 'GET');
    }
  });

  it('ask for an idempotency key on every action on an order (API design §6.2)', () => {
    const actions = ORDER_ROUTES.filter(({ path }) =>
      /\/(?:cancel|archive|unarchive|mark-paid)$/.test(path),
    );
    expect(actions).toHaveLength(4);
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

  it('take each tag once, whatever its case, and a note with words in it', () => {
    expect(updateOrder.body.safeParse({ tags: ['VIP', 'vip'] }).success).toBe(false);
    expect(updateOrder.body.parse({ tags: [' gift '] })).toEqual({ tags: ['gift'] });
    expect(createOrderComment.body.safeParse({ message: '   ' }).success).toBe(false);
  });

  it('show a shopper their own orders, without what staff say of them', () => {
    expect(listOwnOrders).toMatchObject({ customerToken: true });
    expect(listOwnOrders).not.toHaveProperty('cacheable');
    expect(Object.keys(OwnOrder.shape)).not.toContain('tags');
    // The token of the status page is the shopper's.
    expect(Object.keys(Order.shape)).not.toContain('statusToken');
  });
});

// P6-WP8 Verify: who can review what, and which texts wait for staff.
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { reviewableLines, statusOf, suspicionsOf } from './review.ts';

const uuid = (n: number) => `01948ad3-7a4b-7c6e-9a1b-${String(n).padStart(12, '0')}` as Uuid;

const line = (n: number, changes = {}) => ({
  productId: uuid(n),
  quantity: 1,
  fulfilled: 1,
  refunded: 0,
  requiresShipping: true,
  isCustom: false,
  ...changes,
});
const order = (changes = {}) => ({
  status: 'open' as const,
  financialStatus: 'paid',
  test: false,
  ...changes,
});

const products = (
  purchase: Parameters<typeof reviewableLines<ReturnType<typeof line>>>[0],
): readonly Uuid[] => reviewableLines(purchase).map(({ productId }) => productId);

describe('what of an order can be reviewed (CAT-011)', () => {
  it('is what reached the shopper, each product once', () => {
    const lines = [
      line(1),
      line(1, { quantity: 2 }),
      line(2, { fulfilled: 0 }),
      line(3, { requiresShipping: false, fulfilled: 0 }),
      line(4, { refunded: 1 }),
      line(5, { isCustom: true }),
    ];
    expect(products({ order: order(), lines })).toEqual([uuid(1), uuid(3)]);
    // Paid on delivery: what was sent has arrived before staff note the money.
    expect(products({ order: order({ financialStatus: 'pending' }), lines })).toEqual([uuid(1)]);
  });

  it.each([{ test: true }, { status: 'cancelled' }, { financialStatus: 'refunded' }])(
    'is nothing of an order that is no purchase: %j',
    (changes) => {
      expect(products({ order: order(changes), lines: [line(1)] })).toEqual([]);
    },
  );
});

describe('a review that asks for a look', () => {
  const of = (body: string, title = '', authorName = 'Ada') =>
    suspicionsOf({ title, body, authorName });

  it.each([
    'Visit https://cheap.example for more',
    'see WWW.cheap.example',
    'cheaper at bestlamps.shop today',
    'написал на lamps.ru',
  ])('leads elsewhere: %s', (text) => {
    expect(of(text)).toEqual(['link']);
    expect(of('Fine', text)).toEqual(['link']);
  });

  it('is written in capitals, or repeats itself', () => {
    expect(of('DO NOT BUY THIS LAMP EVER AGAIN PEOPLE')).toEqual(['shouting']);
    expect(of('Sooooooooooo good')).toEqual(['repeated']);
    expect(of('buy buy buy buy buy now')).toEqual(['repeated']);
  });

  it.each([
    'Great lamp. It arrived on time.Would buy again!',
    'OK',
    'IKEA and LED: 5/5 …',
    'محصول خیلی خوبی بود، ممنون',
    'Very very very nice, 10.5 cm wide',
  ])('is not what shoppers usually write: %s', (text) => {
    expect(of(text)).toEqual([]);
  });

  it('waits for staff, as does every review where the store wants that', () => {
    expect(statusOf('suspicious', [])).toBe('published');
    expect(statusOf('suspicious', ['link'])).toBe('pending');
    expect(statusOf('all', [])).toBe('pending');
  });
});

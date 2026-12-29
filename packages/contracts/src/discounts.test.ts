import { encodeTypeId, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { applyCartDiscountCode } from './carts.ts';
import { createDiscount, updateDiscount } from './discounts.ts';

const uuid = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-00000000000${String(n)}` as Uuid;
const product = encodeTypeId('prod', uuid(1));

const TEN_PERCENT = {
  code: 'SUMMER10',
  value: { kind: 'percentage', percentageBps: 1_000 },
} as const;

describe('a new discount', () => {
  it('needs only a code and a value', () => {
    expect(createDiscount.body.parse(TEN_PERCENT)).toEqual({
      ...TEN_PERCENT,
      uniqueCodes: false,
      title: '',
      target: { type: 'order' },
      minSubtotal: null,
      minQuantity: null,
      usageLimit: null,
      usageLimitPerCustomer: null,
      endsAt: null,
      enabled: true,
      buyXGetY: null,
      eligibility: { type: 'everyone' },
      priority: 0,
      combinesWith: [],
    });
  });

  it.each([
    ['a code with a space', { code: 'SUMMER 10' }],
    ['a code that starts with a hyphen', { code: '-10' }],
    ['no code', { code: ' ' }],
    ['a percentage of nothing', { value: { kind: 'percentage', percentageBps: 0 } }],
    ['more than all of it', { value: { kind: 'percentage', percentageBps: 10_001 } }],
    ['an amount of nothing', { value: { kind: 'fixed_amount', amount: { amount: 0 } } }],
    ['a value of another kind', { value: { kind: 'free_shipping', percentageBps: 1_000 } }],
    ['no products', { target: { type: 'products', ids: [] } }],
    ['a product twice', { target: { type: 'products', ids: [product, product] } }],
    ['products as collections', { target: { type: 'collections', ids: [product] } }],
    ['a limit of zero', { usageLimit: 0 }],
    ['a date without a time', { startsAt: '2026-12-22' }],
  ])('refuses %s', (_, fields) => {
    expect(createDiscount.body.safeParse({ ...TEN_PERCENT, ...fields }).success).toBe(false);
  });
});

it('a change names only what it changes', () => {
  expect(updateDiscount.body.parse({ enabled: false })).toEqual({ enabled: false });
});

it('a shopper’s code is trimmed, and any other text is left for the store to refuse', () => {
  expect(applyCartDiscountCode.body.parse({ code: '  sommer rabatt ' })).toEqual({
    code: 'sommer rabatt',
  });
  expect(applyCartDiscountCode.body.safeParse({ code: ' ' }).success).toBe(false);
});

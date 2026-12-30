import { money, type Uuid } from '@sb/core';
import { unitsGot } from '@sb/pricing';
import { describe, expect, it } from 'vitest';

import {
  type Basket,
  type Discount,
  type DiscountEvaluation,
  discountIssues,
  type DiscountRefusal,
  evaluateDiscount,
  refusalError,
  stateOf,
} from './discount.ts';

const id = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${String(n).padStart(12, '0')}` as Uuid;
const NOW = new Date('2026-12-22T12:00:00.000Z');
const at = (iso: string) => new Date(iso);

const [SHIRT, MUG, SUMMER, WINTER] = [id(1), id(2), id(11), id(12)] as const;
const [SHIRT_LINE, MUG_LINE] = [id(21), id(22)] as const;

const TEN_PERCENT: Discount = {
  id: id(100),
  code: 'TEN',
  uniqueCodes: false,
  title: '',
  value: { kind: 'percentage', percentageBps: 1_000 },
  target: { type: 'order' },
  minSubtotalAmount: null,
  minQuantity: null,
  usageLimit: null,
  usageLimitPerCustomer: null,
  startsAt: at('2026-12-01T00:00:00.000Z'),
  endsAt: null,
  enabled: true,
  priority: 0,
  combinesWith: [],
  eligibility: { type: 'everyone' },
  usedCount: 0,
  version: 1,
  createdAt: NOW,
  updatedAt: NOW,
};

/** Two shirts of 20.00 and a mug of 10.00. */
const BASKET: Basket = {
  cartId: id(50),
  customerId: null,
  email: null,
  currency: 'EUR',
  lines: [
    { id: SHIRT_LINE, productId: SHIRT, quantity: 2, unitPrice: money(2_000, 'EUR') },
    { id: MUG_LINE, productId: MUG, quantity: 1, unitPrice: money(1_000, 'EUR') },
  ],
};

function evaluated(
  changes: Partial<Discount> | null,
  {
    basket = BASKET,
    use = { total: 0, byCustomer: 0 },
    collections = new Map([[SHIRT, new Set([SUMMER])]]),
    now = NOW,
    subtotal = money(5_000, 'EUR'),
    isMember = false,
  }: Partial<Parameters<typeof evaluateDiscount>[2] & { readonly basket: Basket }> = {},
): DiscountEvaluation {
  const discount = changes === null ? null : { ...TEN_PERCENT, ...changes };
  return evaluateDiscount(discount, basket, {
    use,
    collections,
    subtotal,
    isMember,
    now,
    isOfferMet: ({ buyQuantity, getQuantity }, buy, get) =>
      unitsGot({ buyQuantity, getQuantity, maxApplications: null, buy, get }, basket.lines).size >
      0,
  });
}

const refused = (refusal: DiscountRefusal) => ({ applicable: false, refusal });

describe('when a discount applies', () => {
  const dates = {
    startsAt: at('2026-12-20T00:00:00.000Z'),
    endsAt: at('2026-12-24T00:00:00.000Z'),
  };

  it.each([
    ['2026-12-19T23:59:59.999Z', 'scheduled', 'not_started'],
    ['2026-12-20T00:00:00.000Z', 'active', null],
    ['2026-12-23T23:59:59.999Z', 'active', null],
    ['2026-12-24T00:00:00.000Z', 'expired', 'expired'],
  ] as const)('at %s it is %s', (time, state, reason) => {
    expect(stateOf({ enabled: true, ...dates }, at(time))).toBe(state);
    const evaluation = evaluated(dates, { now: at(time) });
    if (reason === null) expect(evaluation.applicable).toBe(true);
    else expect(evaluation).toEqual(refused({ reason }));
  });

  it('is off whatever its dates once disabled', () => {
    expect(stateOf({ enabled: false, ...dates }, dates.endsAt)).toBe('disabled');
    expect(evaluated({ enabled: false })).toEqual(refused({ reason: 'not_active' }));
  });

  it('is not found when the store has none', () => {
    expect(evaluated(null)).toEqual(refused({ reason: 'not_found' }));
  });
});

describe('usage limits', () => {
  it.each([
    [3, 2, true],
    [3, 3, false],
    [3, 4, false],
    [null, 1_000, true],
  ])('with a limit of %s and %s uses by others: %s', (usageLimit, total, applicable) => {
    const evaluation = evaluated({ usageLimit }, { use: { total, byCustomer: 0 } });
    expect(evaluation.applicable).toBe(applicable);
    if (!applicable) expect(evaluation).toEqual(refused({ reason: 'usage_limit_reached' }));
  });

  it('count one customer’s uses apart from everyone’s', () => {
    const limits = { usageLimit: 10, usageLimitPerCustomer: 1 };
    expect(evaluated(limits, { use: { total: 9, byCustomer: 0 } }).applicable).toBe(true);
    expect(evaluated(limits, { use: { total: 9, byCustomer: 1 } })).toEqual(
      refused({ reason: 'customer_limit_reached' }),
    );
  });
});

describe('what a discount targets', () => {
  it('is the whole order', () => {
    expect(evaluated({})).toEqual({ applicable: true, target: 'order' });
  });

  it('is the lines of the chosen products', () => {
    expect(evaluated({ target: { type: 'products', ids: [MUG] } })).toEqual({
      applicable: true,
      target: { lineIds: [MUG_LINE] },
    });
  });

  it('is the lines of products in the chosen collections', () => {
    expect(evaluated({ target: { type: 'collections', ids: [WINTER, SUMMER] } })).toEqual({
      applicable: true,
      target: { lineIds: [SHIRT_LINE] },
    });
  });

  it.each([
    ['products', { type: 'products', ids: [id(9)] }],
    ['collections', { type: 'collections', ids: [WINTER] }],
  ] as const)('is nothing when the cart has none of the %s', (_, target) => {
    expect(evaluated({ target })).toEqual(refused({ reason: 'no_eligible_items' }));
  });

  it('is nothing in an empty cart', () => {
    expect(evaluated({}, { basket: { ...BASKET, lines: [] } })).toEqual(
      refused({ reason: 'no_eligible_items' }),
    );
  });
});

describe('minimums', () => {
  it('of value count the whole cart before discounts, whatever is targeted', () => {
    const target = { type: 'products', ids: [MUG] } as const;
    expect(evaluated({ target, minSubtotalAmount: 5_000 }).applicable).toBe(true);
    expect(evaluated({ target, minSubtotalAmount: 5_001 })).toEqual(
      refused({ reason: 'minimum_subtotal', minimum: money(5_001, 'EUR') }),
    );
  });

  it('of quantity count every unit', () => {
    expect(evaluated({ minQuantity: 3 }).applicable).toBe(true);
    expect(evaluated({ minQuantity: 4 })).toEqual(
      refused({ reason: 'minimum_quantity', minimum: 4 }),
    );
  });
});

describe('the fields of a discount', () => {
  it('may be any that make sense together', () => {
    expect(discountIssues({ ...TEN_PERCENT, endsAt: at('2027-01-01T00:00:00.000Z') })).toEqual([]);
    expect(discountIssues({ ...TEN_PERCENT, value: { kind: 'free_shipping' } })).toEqual([]);
  });

  it('cannot ship products free, nor end before the start', () => {
    const issues = discountIssues({
      ...TEN_PERCENT,
      value: { kind: 'free_shipping' },
      target: { type: 'products', ids: [MUG] },
      endsAt: TEN_PERCENT.startsAt,
    });
    expect(issues.map(({ path, code }) => [path, code])).toEqual([
      ['target', 'not_supported'],
      ['endsAt', 'invalid_range'],
    ]);
  });
});

describe('a refusal as the API answers it', () => {
  it('names its reason', () => {
    expect(refusalError({ reason: 'expired' })).toMatchObject({
      code: 'discount_not_applicable',
      issues: [{ path: 'code', code: 'expired' }],
      meta: { reason: 'expired' },
    });
  });

  it('says what a minimum is', () => {
    expect(refusalError({ reason: 'minimum_subtotal', minimum: money(5_000, 'EUR') }).meta).toEqual(
      { reason: 'minimum_subtotal', minimumAmount: 5_000 },
    );
    expect(refusalError({ reason: 'minimum_quantity', minimum: 3 }).meta).toEqual({
      reason: 'minimum_quantity',
      minimumQuantity: 3,
    });
  });
});

import { SHIPPING_RATE_KINDS, SHIPPING_RATES_MAX, SHIPPING_ZONES_MAX } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  byPrice,
  normalizeRate,
  rateApplies,
  type RateFields,
  rateIssues,
  RATES_MAX,
  shippedWeight,
  takenIssues,
  zoneContains,
  zoneIssues,
  ZONES_MAX,
} from './shipping.ts';

const rate = (overrides: Partial<RateFields> = {}): RateFields => ({
  name: 'Standard',
  kind: 'flat',
  amount: 490,
  minValue: null,
  maxValue: null,
  deliveryEstimate: '',
  isActive: true,
  ...overrides,
});
const parcel = (merchandiseAmount: number, weightGrams = 0) => ({ merchandiseAmount, weightGrams });

it('has the contract’s limits and kinds', () => {
  expect([ZONES_MAX, RATES_MAX]).toEqual([SHIPPING_ZONES_MAX, SHIPPING_RATES_MAX]);
  expect(SHIPPING_RATE_KINDS.every((kind) => rateApplies(rate({ kind }), parcel(0)))).toBe(true);
});

describe('the countries of a zone', () => {
  const codes = (countries: Parameters<typeof zoneIssues>[0]) =>
    zoneIssues(countries).map(({ path, code }) => `${path}:${code}`);

  it('exist, once each, with regions of their own', () => {
    expect(
      codes([
        { countryCode: 'DE', regionCodes: [] },
        { countryCode: 'US', regionCodes: ['CA', 'NY'] },
      ]),
    ).toEqual([]);
    expect(
      codes([
        { countryCode: 'ZZ', regionCodes: [] },
        { countryCode: 'US', regionCodes: ['XX'] },
        { countryCode: 'US', regionCodes: [] },
      ]),
    ).toEqual([
      'countries[0].countryCode:unknown_country',
      'countries[1].regionCodes:unknown_region',
      'countries[2].countryCode:duplicate',
    ]);
  });

  it('are in no other zone', () => {
    const countries = ['DE', 'AT'].map((countryCode) => ({ countryCode, regionCodes: [] }));
    expect(takenIssues(countries, new Set(['AT']))).toMatchObject([
      { path: 'countries[1].countryCode', code: 'taken' },
    ]);
  });

  it.each([
    ['DE', '', true],
    ['US', 'CA', true],
    ['US', 'TX', false],
    ['US', '', false],
    ['FR', '', false],
  ])('cover %s %s: %s', (countryCode, regionCode, covered) => {
    const countries = [
      { countryCode: 'DE', regionCodes: [] },
      { countryCode: 'US', regionCodes: ['CA'] },
    ];
    expect(zoneContains({ countries }, { countryCode, regionCode })).toBe(covered);
  });
});

describe('a rate', () => {
  it('applies from its lower limit on and below its upper one', () => {
    const middle = rate({ kind: 'price_based', minValue: 1000, maxValue: 5000 });
    const applied = [999, 1000, 4999, 5000].map((value) => rateApplies(middle, parcel(value)));
    expect(applied).toEqual([false, true, true, false]);
    const heavy = rate({ kind: 'weight_based', minValue: 2000 });
    expect([1999, 2000].map((grams) => rateApplies(heavy, parcel(0, grams)))).toEqual([
      false,
      true,
    ]);
  });

  it('does not apply while it is off', () => {
    expect(rateApplies(rate({ isActive: false }), parcel(100))).toBe(false);
  });

  it('has a range only when it depends on something, and one that is not empty', () => {
    expect(normalizeRate(rate({ minValue: 5, maxValue: 6 }))).toEqual(rate());
    const priced = normalizeRate(rate({ kind: 'price_based', maxValue: 0 }));
    expect(priced.minValue).toBe(0);
    expect(rateIssues(priced)).toMatchObject([{ path: 'maxValue', code: 'below_minimum' }]);
    expect(rateIssues({ ...priced, maxValue: null })).toEqual([]);
  });

  it('comes before the dearer ones', () => {
    const rates = [
      { name: 'B', amount: 5 },
      { name: 'A', amount: 5 },
      { name: 'Z', amount: 0 },
    ];
    expect(byPrice(rates).map(({ name }) => name)).toEqual(['Z', 'A', 'B']);
  });
});

it('weighs only what ships, and says when nothing does (FUL-003)', () => {
  const lamp = { quantity: 2, requiresShipping: true, weightGrams: 750 };
  const card = { quantity: 9, requiresShipping: false, weightGrams: 10 };
  expect(shippedWeight([lamp, card, { ...lamp, weightGrams: null }])).toBe(1500);
  expect(shippedWeight([card])).toBeNull();
  expect(shippedWeight([])).toBeNull();
});

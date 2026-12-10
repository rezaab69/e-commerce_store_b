import { describe, expect, it } from 'vitest';

import { countsOf } from './counts.ts';

const LEVELS = new Map([
  ['variant_a', 5],
  ['variant_b', 0],
  ['variant_c', 12],
]);

describe('counted quantities (INV-002)', () => {
  it('become changes for the values that differ from what is on hand', () => {
    expect(
      countsOf(
        new Map([
          ['variant_a', ' 7 '],
          ['variant_b', '0'],
          ['variant_c', '12'],
        ]),
        LEVELS,
        'en',
      ),
    ).toEqual({ ok: true, changes: [{ variantId: 'variant_a', onHand: 7 }] });
    expect(countsOf(new Map([['variant_c', '١٣']]), LEVELS, 'ar-EG')).toEqual({
      ok: true,
      changes: [{ variantId: 'variant_c', onHand: 13 }],
    });
  });

  it('report the values that are not whole numbers of zero or more', () => {
    expect(
      countsOf(
        new Map([
          ['variant_a', '-1'],
          ['variant_b', '2.5'],
          ['variant_c', ''],
        ]),
        LEVELS,
        'en',
      ),
    ).toEqual({ ok: false, invalid: ['variant_a', 'variant_b', 'variant_c'] });
  });

  it('refuse more than the API takes', () => {
    expect(countsOf(new Map([['variant_a', '1000000000']]), LEVELS, 'en')).toEqual({
      ok: true,
      changes: [{ variantId: 'variant_a', onHand: 1_000_000_000 }],
    });
    expect(countsOf(new Map([['variant_a', '1000000001']]), LEVELS, 'en')).toEqual({
      ok: false,
      invalid: ['variant_a'],
    });
  });
});

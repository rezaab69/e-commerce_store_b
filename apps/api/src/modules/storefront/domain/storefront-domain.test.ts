import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { hostnameOf } from './hostname.ts';
import { formerPrice, shownPrice } from './shown-price.ts';

describe('hostnameOf', () => {
  it.each([
    ['shop.example.com', 'shop.example.com'],
    ['Shop.Example.com:3000', 'shop.example.com'],
    ['shop.example.com.', 'shop.example.com'],
    ['lamps.stores.localhost:3000', 'lamps.stores.localhost'],
    ['xn--bcher-kva.example', 'xn--bcher-kva.example'],
    ['', null],
    ['[::1]:3000', null],
    ['shop.example.com/admin', null],
    ['a b.com', null],
    [`${'a'.repeat(260)}.com`, null],
  ])('reads %j as %j', (host, expected) => {
    expect(hostnameOf(host)).toBe(expected);
  });
});

describe('shownPrice', () => {
  const variant = (priceAmount: number, compareAtAmount: number | null = null) => ({
    priceAmount,
    compareAtAmount,
  });

  it('is the lowest, with the former price of that variant', () => {
    expect(shownPrice([variant(900, 1_200), variant(500, 700), variant(500, 999)])).toEqual({
      amount: 500,
      compareAtAmount: 700,
      varies: true,
    });
  });

  it('shows a former price only when it is higher', () => {
    expect(formerPrice(variant(500, 500))).toBeNull();
    expect(formerPrice(variant(500, 400))).toBeNull();
    expect(formerPrice(variant(500))).toBeNull();
    expect(formerPrice(variant(500, 501))).toBe(501);
  });

  it('is null without variants', () => {
    expect(shownPrice([])).toBeNull();
  });

  it('never exceeds any variant’s, and varies exactly when two differ (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.nat(1_000), { minLength: 1 }), (amounts) => {
        const shown = shownPrice(amounts.map((amount) => variant(amount)));
        expect(shown?.amount).toBe(Math.min(...amounts));
        expect(shown?.varies).toBe(new Set(amounts).size > 1);
      }),
    );
  });
});

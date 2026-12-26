import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  availabilityOf,
  type CartLineRecord,
  type LiveLine,
  type LiveVariant,
} from '../domain/cart.ts';
import { priceCart } from './pricing.ts';

const LINE_A = '0193a9c4-1a2b-7c3d-8e4f-00000000000a' as Uuid;
const LINE_B = '0193a9c4-1a2b-7c3d-8e4f-00000000000b' as Uuid;
const VARIANT = '0193a9c4-1a2b-7c3d-8e4f-0000000000f1' as Uuid;
const OTHER_VARIANT = '0193a9c4-1a2b-7c3d-8e4f-0000000000f2' as Uuid;

const SHIRT: LiveVariant = {
  priceAmount: 1999,
  title: 'M / Blue',
  productTitle: 'Shirt',
  taxable: true,
};
const TAXES = { pricesIncludeTax: false, taxShipping: false, rates: [] };
const UNLIMITED = { available: 0, limited: false };

function line(overrides: Partial<CartLineRecord> = {}): CartLineRecord {
  return {
    id: LINE_A,
    variantId: VARIANT,
    quantity: 2,
    properties: [],
    position: 0,
    seenPriceAmount: 1999,
    seenAvailable: true,
    productTitle: 'Shirt',
    variantTitle: 'M / Blue',
    fixedPriceAmount: null,
    custom: null,
    ...overrides,
  };
}

function live(
  record: CartLineRecord,
  variant: LiveVariant | undefined,
  stock = UNLIMITED,
): LiveLine {
  return { line: record, variant, availability: availabilityOf(record.quantity, variant, stock) };
}

describe('the cart’s totals (CRT-002)', () => {
  it('are the engine’s, from live prices', () => {
    const priced = priceCart(
      'EUR',
      [
        live(line({ quantity: 2, seenPriceAmount: 1500 }), SHIRT),
        live(line({ id: LINE_B, variantId: OTHER_VARIANT, quantity: 1 }), {
          ...SHIRT,
          priceAmount: 4500,
        }),
      ],
      TAXES,
      [],
    );

    expect(priced.totals.subtotal.amount).toBe(8498);
    expect(priced.totals.total.amount).toBe(8498);
    expect(priced.totals.taxesIncluded).toBe(false);
    expect(priced.totals.calculationVersion).toBe(1);
    expect(priced.lines.get(LINE_A)?.unitPrice.amount).toBe(1999);
    expect(priced.lines.get(LINE_A)?.subtotal.amount).toBe(3998);
  });

  it('leave out a line no longer sold, which shows its last price', () => {
    const priced = priceCart(
      'JPY',
      [
        live(line({ quantity: 3, seenPriceAmount: 500 }), undefined),
        live(line({ id: LINE_B, quantity: 1 }), { ...SHIRT, priceAmount: 1200 }),
      ],
      TAXES,
      [],
    );

    expect(priced.totals.total.amount).toBe(1200);
    expect(priced.lines.get(LINE_A)).toMatchObject({
      unitPrice: { amount: 500, currency: 'JPY' },
      subtotal: { amount: 1500, currency: 'JPY' },
      total: { amount: 1500, currency: 'JPY' },
    });
  });

  it('say that prices include tax where the store’s do, and tax only what is taxable', () => {
    const rates = [{ name: 'VAT', rate: '0.25' }];
    const priced = priceCart(
      'EUR',
      [
        live(line({ quantity: 1 }), { ...SHIRT, priceAmount: 1000 }),
        live(line({ id: LINE_B, quantity: 1 }), { ...SHIRT, priceAmount: 1000, taxable: false }),
      ],
      { pricesIncludeTax: true, taxShipping: false, rates },
      [],
    );
    expect(priced.totals).toMatchObject({
      taxesIncluded: true,
      taxTotal: { amount: 200 },
      total: { amount: 2000 },
    });
  });

  it('are zero for an empty cart', () => {
    expect(priceCart('KWD', [], TAXES, []).totals.total).toEqual({ amount: 0, currency: 'KWD' });
  });

  it('take off the discounts that apply, line by line', () => {
    const base = { id: 'd1', code: 'TEN', title: 'TEN' };
    const lines = [
      live(line({ quantity: 1 }), { ...SHIRT, priceAmount: 1000 }),
      live(line({ id: LINE_B, quantity: 1 }), { ...SHIRT, priceAmount: 500 }),
    ];
    const priced = priceCart('EUR', lines, TAXES, [
      { ...base, kind: 'percentage', percentageBps: 1_000, target: { lineIds: [LINE_A] } },
    ]);
    expect(priced.totals).toMatchObject({
      discountTotal: { amount: 100 },
      total: { amount: 1400 },
    });
    expect(priced.lines.get(LINE_A)).toMatchObject({ discount: { amount: 100 } });
    expect(priced.lines.get(LINE_B)).toMatchObject({ discount: { amount: 0 } });
  });
});

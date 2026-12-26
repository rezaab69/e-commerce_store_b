import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  availabilityOf,
  CART_LIMITS,
  type CartLineRecord,
  checkLineCount,
  checkQuantity,
  type LiveLine,
  type LiveVariant,
  matchingLine,
  noticesOf,
  sameProperties,
} from './cart.ts';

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

describe('whether a line can be bought (P4.2.3)', () => {
  it('sells without limit what is untracked or keeps selling', () => {
    expect(availabilityOf(500, SHIRT, UNLIMITED)).toEqual({
      available: true,
      reason: null,
      quantityAvailable: null,
    });
  });

  it('sells a variant that stops selling up to what is available', () => {
    expect(availabilityOf(3, SHIRT, { available: 3, limited: true })).toEqual({
      available: true,
      reason: null,
      quantityAvailable: 3,
    });
    expect(availabilityOf(4, SHIRT, { available: 3, limited: true })).toEqual({
      available: false,
      reason: 'insufficient_stock',
      quantityAvailable: 3,
    });
  });

  it('does not sell a variant that is gone or of a product no longer active', () => {
    expect(availabilityOf(1, undefined, UNLIMITED)).toEqual({
      available: false,
      reason: 'unavailable',
      quantityAvailable: 0,
    });
    expect(availabilityOf(1, SHIRT, undefined).reason).toBe('unavailable');
  });
});

describe('what a line may grow to', () => {
  it('accepts what can be bought', () => {
    expect(checkQuantity(2, SHIRT, { available: 2, limited: true }, 'quantity').ok).toBe(true);
  });

  it('refuses more than is available, with what is', () => {
    const checked = checkQuantity(3, SHIRT, { available: 2, limited: true }, 'quantity');

    expect(checked.ok ? null : [checked.error.code, checked.error.meta]).toEqual([
      'insufficient_stock',
      { available: 2 },
    ]);
  });

  it('refuses a variant shoppers cannot buy, at the field', () => {
    const checked = checkQuantity(1, undefined, undefined, 'variantId');

    expect(checked.ok ? null : [checked.error.code, checked.error.issues[0]?.path]).toEqual([
      'validation_error',
      'variantId',
    ]);
  });

  it('refuses more units than a line holds', () => {
    const checked = checkQuantity(CART_LIMITS.quantity + 1, SHIRT, UNLIMITED, 'quantity');

    expect(checked.ok ? null : checked.error.issues[0]?.code).toBe('too_big');
  });

  it('refuses a new line once the cart is full', () => {
    expect(checkLineCount(CART_LIMITS.lines - 1).ok).toBe(true);
    expect(checkLineCount(CART_LIMITS.lines).ok).toBe(false);
  });
});

describe('the line an added line joins (CRT-005)', () => {
  const engraved = line({ properties: [{ name: 'Engraving', value: 'Ada' }] });
  const plain = line({ id: LINE_B });

  it('is the same variant with the same properties, in any order', () => {
    expect(
      sameProperties(
        [
          { name: 'a', value: '1' },
          { name: 'b', value: '2' },
        ],
        [
          { name: 'b', value: '2' },
          { name: 'a', value: '1' },
        ],
      ),
    ).toBe(true);
    expect(matchingLine([engraved, plain], VARIANT, [])).toBe(plain);
    expect(matchingLine([engraved, plain], VARIANT, [{ name: 'Engraving', value: 'Ada' }])).toBe(
      engraved,
    );
  });

  it('is none for other properties or another variant', () => {
    expect(
      matchingLine([engraved], VARIANT, [{ name: 'Engraving', value: 'Bob' }]),
    ).toBeUndefined();
    expect(matchingLine([plain], OTHER_VARIANT, [])).toBeUndefined();
    expect(sameProperties([{ name: 'a', value: '1' }], [])).toBe(false);
  });
});

describe('what changed since the shopper last saw the cart (P4.2.5)', () => {
  it('says nothing and writes nothing when nothing changed', () => {
    expect(noticesOf([live(line(), SHIRT)])).toEqual({ notices: [], seen: [] });
  });

  it('tells a new price once, and keeps it as seen', () => {
    const { notices, seen } = noticesOf([live(line(), { ...SHIRT, priceAmount: 2499 })]);

    expect(notices).toEqual([
      { code: 'price_changed', lineId: LINE_A, previousAmount: 1999, amount: 2499 },
    ]);
    expect(seen).toEqual([
      {
        lineId: LINE_A,
        seenPriceAmount: 2499,
        seenAvailable: true,
        productTitle: 'Shirt',
        variantTitle: 'M / Blue',
      },
    ]);
  });

  it('tells a line that can no longer be bought, and keeps its last price and titles', () => {
    const { notices, seen } = noticesOf([live(line(), undefined)]);

    expect(notices).toEqual([
      {
        code: 'availability_changed',
        lineId: LINE_A,
        availability: { available: false, reason: 'unavailable', quantityAvailable: 0 },
      },
    ]);
    expect(seen[0]).toMatchObject({
      seenPriceAmount: 1999,
      seenAvailable: false,
      productTitle: 'Shirt',
    });
  });

  it('tells stock that fell below the line, and a line that can be bought again', () => {
    const short = noticesOf([live(line({ quantity: 3 }), SHIRT, { available: 1, limited: true })]);
    const back = noticesOf([live(line({ seenAvailable: false }), SHIRT)]);

    expect(short.notices.map(({ code }) => code)).toEqual(['availability_changed']);
    expect(back.notices).toEqual([
      {
        code: 'availability_changed',
        lineId: LINE_A,
        availability: { available: true, reason: null, quantityAvailable: null },
      },
    ]);
  });

  it('keeps a renamed product without a notice', () => {
    const { notices, seen } = noticesOf([live(line(), { ...SHIRT, productTitle: 'Linen shirt' })]);

    expect(notices).toEqual([]);
    expect(seen.map(({ productTitle }) => productTitle)).toEqual(['Linen shirt']);
  });
});

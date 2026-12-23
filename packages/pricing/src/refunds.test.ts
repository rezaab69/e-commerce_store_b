import { type CurrencyCode, money } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { calculateRefund, type RefundInput } from './refunds.ts';
import { calculateTotals } from './totals.ts';

const eur = (amount: number) => money(amount, 'EUR');

/** Three mugs for 10.00 together less 1.00, 19% on top; shipping 5.00 less 1.00, 0.76 of tax. */
const INPUT: RefundInput = {
  currency: 'EUR',
  taxesIncluded: false,
  lines: [
    {
      id: 'mugs',
      quantity: 3,
      refundedQuantity: 0,
      subtotal: eur(1_000),
      discount: eur(100),
      tax: eur(171),
    },
  ],
  shipping: { amount: eur(500), discount: eur(100), tax: eur(76) },
  refundedShipping: eur(0),
  captured: eur(1_547),
  refunded: eur(0),
  selected: [],
  shippingAmount: eur(0),
};

const breakdownOf = (change: Partial<RefundInput>) => {
  const result = calculateRefund({ ...INPUT, ...change });
  if (!result.ok) throw new Error(result.error.code);
  return result.value;
};

describe('what a refund comes to (PAY-004; commerce flows §8)', () => {
  it('is each unit’s share of the price, the discount and the tax', () => {
    expect(breakdownOf({ selected: [{ lineId: 'mugs', quantity: 1 }] })).toEqual({
      lines: [
        {
          id: 'mugs',
          quantity: 1,
          subtotal: eur(333),
          discount: eur(33),
          tax: eur(57),
          total: eur(357),
        },
      ],
      shipping: eur(0),
      maximumShipping: eur(476),
      suggested: eur(357),
      maximum: eur(1_547),
    });
  });

  it('adds up to the whole line, however it is split', () => {
    const [mugs] = INPUT.lines;
    if (mugs === undefined) throw new Error('no line');
    const parts = [0, 1, 2].map((refundedQuantity) =>
      breakdownOf({
        lines: [{ ...mugs, refundedQuantity }],
        selected: [{ lineId: 'mugs', quantity: 1 }],
      }),
    );
    expect(parts.map(({ suggested }) => suggested.amount)).toEqual([357, 357, 357]);
    expect(
      breakdownOf({ selected: [{ lineId: 'mugs', quantity: 3 }], shippingAmount: eur(476) })
        .suggested,
    ).toEqual(eur(1_547));
  });

  it('counts tax once where the prices contain it', () => {
    const { lines, maximumShipping } = breakdownOf({
      taxesIncluded: true,
      selected: [{ lineId: 'mugs', quantity: 3 }],
    });
    expect(lines[0]?.total).toEqual(eur(900));
    expect(maximumShipping).toEqual(eur(400));
  });

  it('suggests no more than is left, after amounts that followed no line', () => {
    expect(
      breakdownOf({ refunded: eur(1_500), selected: [{ lineId: 'mugs', quantity: 3 }] }),
    ).toMatchObject({ suggested: eur(47), maximum: eur(47), maximumShipping: eur(47) });
  });

  it('refuses what the order does not have (any more)', () => {
    const errorOf = (change: Partial<RefundInput>) => {
      const result = calculateRefund({ ...INPUT, ...change });
      return result.ok ? null : result.error;
    };
    expect(errorOf({ selected: [{ lineId: 'lamp', quantity: 1 }] })).toEqual({
      code: 'unknown_line',
      index: 0,
    });
    for (const quantity of [0, 4, 1.5]) {
      expect(errorOf({ selected: [{ lineId: 'mugs', quantity }] })).toEqual({
        code: 'invalid_quantity',
        index: 0,
      });
    }
    const twice = { lineId: 'mugs', quantity: 1 };
    expect(errorOf({ selected: [twice, twice] })).toEqual({ code: 'duplicate_line', index: 1 });
    for (const shippingAmount of [eur(477), eur(-1)]) {
      expect(errorOf({ shippingAmount })).toEqual({ code: 'invalid_shipping_amount' });
    }
    expect(errorOf({ shipping: null, shippingAmount: eur(1) })).toEqual({
      code: 'invalid_shipping_amount',
    });
  });
});

describe('any order, refunded in any steps (P4-WP9 Verify)', () => {
  const orders = fc.record({
    currency: fc.constantFrom<CurrencyCode>('JPY', 'USD', 'KWD'),
    lines: fc.array(
      fc.record({
        unitPrice: fc.integer({ min: 0, max: 1_000_000 }),
        quantity: fc.integer({ min: 1, max: 9 }),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    discount: fc.integer({ min: 0, max: 10_000 }),
    shipping: fc.option(fc.integer({ min: 0, max: 50_000 })),
    taxesIncluded: fc.boolean(),
    taxRate: fc.integer({ min: 0, max: 300_000 }),
    /** How the units are given back: one after the other, in this order. */
    order: fc.infiniteStream(fc.nat()),
  });

  it('gives back exactly what was paid, never more, and no step less than nothing', () => {
    fc.assert(
      fc.property(
        orders,
        ({ currency, lines, discount, shipping, taxesIncluded, taxRate, order }) => {
          const zero = money(0, currency);
          const totals = calculateTotals({
            currency,
            lines: lines.map(({ unitPrice, quantity }, index) => ({
              id: String(index),
              unitPrice: money(unitPrice, currency),
              quantity,
              taxable: true,
            })),
            discounts: [
              {
                id: 'd',
                code: null,
                title: '',
                kind: 'percentage',
                percentageBps: discount,
                target: 'order',
              },
            ],
            shipping:
              shipping === null ? null : { title: '', code: '', amount: money(shipping, currency) },
            tax: {
              pricesIncludeTax: taxesIncluded,
              taxShipping: true,
              rates: [{ name: '', rate: `0.${String(taxRate).padStart(6, '0')}` }],
            },
          });
          if (!totals.ok) throw new Error(totals.error);
          const paid = totals.value;
          const refundedOf = new Map(paid.lines.map(({ id }) => [id, 0]));
          let refunded = 0;
          const step = (selected: RefundInput['selected'], shippingToo: boolean) => {
            const input: RefundInput = {
              currency,
              taxesIncluded,
              lines: paid.lines.map((line) => ({
                ...line,
                refundedQuantity: refundedOf.get(line.id) ?? 0,
              })),
              shipping: paid.shipping,
              refundedShipping: zero,
              captured: paid.total,
              refunded: money(refunded, currency),
              selected,
              shippingAmount: zero,
            };
            const preview = calculateRefund(input);
            if (!preview.ok) throw new Error(preview.error.code);
            const result = shippingToo
              ? calculateRefund({ ...input, shippingAmount: preview.value.maximumShipping })
              : preview;
            if (!result.ok) throw new Error(result.error.code);
            const { suggested, maximum, lines: shares } = result.value;
            expect(suggested.amount).toBeGreaterThanOrEqual(0);
            expect(suggested.amount).toBeLessThanOrEqual(maximum.amount);
            for (const { subtotal, discount: off, tax, total } of shares) {
              for (const part of [subtotal, off, tax, total]) {
                expect(part.amount).toBeGreaterThanOrEqual(0);
              }
            }
            refunded += suggested.amount;
            expect(refunded).toBeLessThanOrEqual(paid.total.amount);
          };
          for (const pick of order) {
            const left = paid.lines.filter(
              ({ id, quantity }) => (refundedOf.get(id) ?? 0) < quantity,
            );
            const line = left[pick % left.length];
            if (line === undefined) break;
            step([{ lineId: line.id, quantity: 1 }], false);
            refundedOf.set(line.id, (refundedOf.get(line.id) ?? 0) + 1);
          }
          step([], true);
          expect(refunded).toBe(paid.total.amount);
        },
      ),
    );
  });
});

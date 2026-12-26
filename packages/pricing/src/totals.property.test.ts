// The invariants of the totals engine (commerce flows §2.4, testing strategy §5.2), over generated
// carts in currencies with zero, two and three decimal places.
import { type CurrencyCode, type Money, money } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  calculateTotals,
  type PricingDiscount,
  type PricingInput,
  type TotalsBreakdown,
} from './totals.ts';

const CURRENCIES = ['JPY', 'USD', 'KWD'] as const satisfies readonly CurrencyCode[];

/** A rate of numeric(9,6) up to 30%. */
const rate = fc
  .integer({ min: 0, max: 300_000 })
  .map((millionths) => `0.${String(millionths).padStart(6, '0')}`);

function inputOf(currency: CurrencyCode): fc.Arbitrary<PricingInput> {
  const amount = (max: number) =>
    fc.integer({ min: 0, max }).map((units) => money(units, currency));
  return fc
    .record({
      lines: fc.array(
        fc.record({
          unitPrice: amount(1_000_000),
          quantity: fc.integer({ min: 1, max: 20 }),
          taxable: fc.boolean(),
        }),
        { maxLength: 6 },
      ),
      discounts: fc.array(
        fc.oneof(
          fc.record({
            kind: fc.constant('percentage' as const),
            percentageBps: fc.integer({ min: 0, max: 10_000 }),
            targets: fc.option(fc.array(fc.nat({ max: 5 }), { maxLength: 4 })),
          }),
          fc.record({
            kind: fc.constant('fixed_amount' as const),
            amount: amount(2_000_000),
            targets: fc.option(fc.array(fc.nat({ max: 5 }), { maxLength: 4 })),
          }),
          fc.record({
            kind: fc.constant('buy_x_get_y' as const),
            percentageBps: fc.integer({ min: 0, max: 10_000 }),
            buyQuantity: fc.integer({ min: 1, max: 5 }),
            getQuantity: fc.integer({ min: 1, max: 5 }),
            maxApplications: fc.option(fc.integer({ min: 1, max: 3 })),
            targets: fc.option(fc.array(fc.nat({ max: 5 }), { maxLength: 4 })),
            got: fc.option(fc.array(fc.nat({ max: 5 }), { maxLength: 4 })),
          }),
          fc.record({ kind: fc.constant('free_shipping' as const) }),
        ),
        { maxLength: 3 },
      ),
      shipping: fc.option(amount(50_000)),
      pricesIncludeTax: fc.boolean(),
      taxShipping: fc.boolean(),
      rates: fc.array(rate, { maxLength: 3 }),
    })
    .map(({ lines, discounts, shipping, pricesIncludeTax, taxShipping, rates }) => {
      const ids = lines.map((_, index) => `line-${String(index)}`);
      return {
        currency,
        lines: lines.map((line, index) => ({ id: ids[index] ?? '', ...line })),
        discounts: discounts.map((discount, index): PricingDiscount => {
          const base = { id: `discount-${String(index)}`, code: null, title: 'Discount' };
          if (discount.kind === 'free_shipping') return { ...base, kind: 'free_shipping' };
          // Targets that name lines the cart has; none left means the whole order.
          const poolOf = (targets: readonly number[] | null) => {
            const lineIds = (targets ?? []).flatMap((target) => ids[target] ?? []);
            return lineIds.length === 0 ? ('order' as const) : { lineIds };
          };
          const target = poolOf(discount.targets);
          if (discount.kind === 'buy_x_get_y') {
            const { kind, percentageBps, buyQuantity, getQuantity, maxApplications } = discount;
            return {
              ...base,
              kind,
              percentageBps,
              buyQuantity,
              getQuantity,
              maxApplications,
              buy: target,
              get: poolOf(discount.got),
            };
          }
          return discount.kind === 'percentage'
            ? { ...base, kind: 'percentage', percentageBps: discount.percentageBps, target }
            : { ...base, kind: 'fixed_amount', amount: discount.amount, target };
        }),
        shipping: shipping === null ? null : { title: 'Rate', code: 'rate', amount: shipping },
        tax: {
          pricesIncludeTax,
          taxShipping,
          rates: rates.map((value, index) => ({ name: `Rate ${String(index)}`, rate: value })),
        },
      };
    });
}

const anyInput = fc.constantFrom(...CURRENCIES).chain(inputOf);

function totalsOf(input: PricingInput): TotalsBreakdown {
  const result = calculateTotals(input);
  if (!result.ok) throw new Error(`Unexpected error: ${result.error}`);
  return result.value;
}

/** Every amount of money anywhere in `value`. */
function moneyIn(value: unknown): Money[] {
  if (typeof value !== 'object' || value === null) return [];
  if ('amount' in value && 'currency' in value && typeof value.amount === 'number') {
    return [value as Money];
  }
  return Object.values(value).flatMap(moneyIn);
}

const sum = (values: readonly Money[]) => values.reduce((total, { amount }) => total + amount, 0);

describe('the totals engine’s invariants (commerce flows §2.4)', () => {
  it('gives only non-negative whole amounts, in the cart’s currency', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        for (const amount of moneyIn(totalsOf(input))) {
          expect(Number.isSafeInteger(amount.amount)).toBe(true);
          expect(amount.amount).toBeGreaterThanOrEqual(0);
          expect(amount.currency).toBe(input.currency);
        }
      }),
    );
  });

  it('allocates every discount exactly, and never takes a line below zero', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const totals = totalsOf(input);
        for (const discount of totals.discounts) {
          const allocated = sum(
            totals.lines.flatMap((line) =>
              line.discountAllocations
                .filter((allocation) => allocation.discountId === discount.id)
                .map((allocation) => allocation.amount),
            ),
          );
          const onShipping = discount.target === 'shipping' ? discount.amount.amount : 0;
          expect(allocated + onShipping).toBe(discount.amount.amount);
        }
        for (const line of totals.lines) {
          expect(sum(line.discountAllocations.map((allocation) => allocation.amount))).toBe(
            line.discount.amount,
          );
          expect(line.net.amount).toBe(line.subtotal.amount - line.discount.amount);
          expect(sum(line.taxLines.map((taxLine) => taxLine.amount))).toBe(line.tax.amount);
        }
      }),
    );
  });

  it('makes every total the sum of its parts', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        const totals = totalsOf(input);
        const shipping = totals.shipping;
        const shippingNet = shipping?.net.amount ?? 0;
        const shippingTax = shipping?.tax.amount ?? 0;
        expect(totals.subtotal.amount).toBe(sum(totals.lines.map((line) => line.subtotal)));
        expect(totals.discountTotal.amount).toBe(sum(totals.discounts.map((d) => d.amount)));
        expect(totals.taxTotal.amount).toBe(
          sum(totals.lines.map((line) => line.tax)) + shippingTax,
        );
        expect(totals.taxTotal.amount).toBe(sum(totals.taxLines.map((taxLine) => taxLine.amount)));
        const nets = sum(totals.lines.map((line) => line.net)) + shippingNet;
        expect(totals.total.amount).toBe(
          totals.taxesIncluded ? nets : nets + totals.taxTotal.amount,
        );
        expect(totals.total.amount).toBe(
          totals.subtotal.amount -
            totals.discountTotal.amount +
            totals.shippingTotal.amount +
            (totals.taxesIncluded ? 0 : totals.taxTotal.amount),
        );
      }),
    );
  });

  it('gives the same output for the same input', () => {
    fc.assert(
      fc.property(anyInput, (input) => {
        expect(calculateTotals(structuredClone(input))).toEqual(calculateTotals(input));
      }),
    );
  });

  it('agrees within one minor unit per tax line, tax-inclusive and tax-exclusive, for one rate', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CURRENCIES),
        fc.integer({ min: 0, max: 100_000_000 }),
        rate,
        (currency, net, taxRate) => {
          const priced = (amount: number, pricesIncludeTax: boolean) =>
            totalsOf({
              currency,
              lines: [
                { id: 'line', unitPrice: money(amount, currency), quantity: 1, taxable: true },
              ],
              discounts: [],
              shipping: null,
              tax: {
                pricesIncludeTax,
                taxShipping: false,
                rates: [{ name: 'Tax', rate: taxRate }],
              },
            });
          // The net price with its tax added, then that gross price with its tax contained.
          const exclusive = priced(net, false).taxTotal.amount;
          const inclusive = priced(net + exclusive, true).taxTotal.amount;
          expect(Math.abs(inclusive - exclusive)).toBeLessThanOrEqual(1);
        },
      ),
    );
  });
});

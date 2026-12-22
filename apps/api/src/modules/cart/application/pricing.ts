// A cart's amounts (CRT-002; commerce flows §2): the one totals engine (`@sb/pricing`) computes them
// from live prices.
import { type CurrencyCode, type Money, money, type Uuid } from '@sb/core';
import {
  calculateTotals,
  multiplyMoney,
  type PricingDiscount,
  type TotalsBreakdown,
} from '@sb/pricing';

import type { LiveLine } from '../domain/cart.ts';
import type { CartTaxes } from './ports.ts';

/** A line's amounts: from the engine while it is sold, from its last price once it is not. */
export interface LineAmounts {
  readonly unitPrice: Money;
  readonly subtotal: Money;
  readonly discount: Money;
  readonly total: Money;
}

export interface PricedCart {
  readonly totals: TotalsBreakdown;
  readonly lines: ReadonlyMap<Uuid, LineAmounts>;
}

/**
 * The cart's totals (commerce flows §2), recalculated from live prices. Lines no longer sold are
 * left out of the totals and shown at their last price. `discounts` are those that apply (§9).
 * `taxes` says whether the prices include tax; it has no rates and there is no shipping until the
 * checkout knows the destination (P4-WP7).
 */
export function priceCart(
  currency: CurrencyCode,
  lines: readonly LiveLine[],
  taxes: CartTaxes,
  discounts: readonly PricingDiscount[],
): PricedCart {
  const sold = lines.filter(({ variant }) => variant !== undefined);
  const totals = calculateTotals({
    currency,
    lines: sold.map(({ line, variant }) => ({
      id: line.id,
      unitPrice: money(variant?.priceAmount ?? 0, currency),
      quantity: line.quantity,
      taxable: variant?.taxable ?? true,
    })),
    discounts,
    shipping: null,
    tax: taxes,
  });
  // The prices come from the catalog, which keeps them within the contract's bounds, and a cart
  // holds at most 100 lines of 9,999 units: an error here is a defect.
  if (!totals.ok) throw new Error(`The totals engine refused a cart: ${totals.error}`);
  const amounts = new Map<Uuid, LineAmounts>();
  for (const breakdown of totals.value.lines) {
    amounts.set(breakdown.id as Uuid, {
      unitPrice: breakdown.unitPrice,
      subtotal: breakdown.subtotal,
      discount: breakdown.discount,
      total: breakdown.total,
    });
  }
  for (const { line, variant } of lines) {
    if (variant !== undefined) continue;
    const unitPrice = money(line.seenPriceAmount, currency);
    const subtotal = multiplyMoney(unitPrice, line.quantity);
    amounts.set(line.id, { unitPrice, subtotal, discount: money(0, currency), total: subtotal });
  }
  return { totals: totals.value, lines: amounts };
}

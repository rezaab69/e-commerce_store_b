// A discount that applies, as the totals engine (`@sb/pricing`) takes it.
import { type CurrencyCode, money } from '@sb/core';
import type { PricingDiscount } from '@sb/pricing';

import type { Discount, LinePool } from '../domain/discount.ts';

export function pricingDiscountOf(
  { id, code, title, value }: Discount,
  { target, get = target }: { readonly target: LinePool; readonly get?: LinePool },
  currency: CurrencyCode,
): PricingDiscount {
  const base = { id, code: code === '' ? null : code, title: title === '' ? code : title };
  switch (value.kind) {
    case 'percentage':
      return { ...base, kind: value.kind, percentageBps: value.percentageBps, target };
    case 'fixed_amount':
      return { ...base, kind: value.kind, amount: money(value.amount, currency), target };
    case 'buy_x_get_y':
      return {
        ...base,
        kind: value.kind,
        percentageBps: value.percentageBps,
        buy: target,
        buyQuantity: value.buyQuantity,
        get,
        getQuantity: value.getQuantity,
        maxApplications: value.maxUsesPerOrder,
      };
    case 'free_shipping':
      return { ...base, kind: value.kind };
  }
}

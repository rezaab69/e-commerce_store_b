// A discount that applies, as the totals engine (`@sb/pricing`) takes it.
import { type CurrencyCode, money } from '@sb/core';
import type { DiscountTarget as PricingTarget, PricingDiscount } from '@sb/pricing';

import type { Discount } from '../domain/discount.ts';

export function pricingDiscountOf(
  { id, code, title, value }: Discount,
  target: PricingTarget,
  currency: CurrencyCode,
): PricingDiscount {
  const base = { id, code, title: title === '' ? code : title };
  switch (value.kind) {
    case 'percentage':
      return { ...base, kind: value.kind, percentageBps: value.percentageBps, target };
    case 'fixed_amount':
      return { ...base, kind: value.kind, amount: money(value.amount, currency), target };
    case 'free_shipping':
      return { ...base, kind: value.kind };
  }
}

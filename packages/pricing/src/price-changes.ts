// New prices from old ones, for many products at once (CAT-006; P8.7.5).
import { type Money, money } from '@sb/core';

import { addMoney, moneyOf } from './money.ts';
import { BASIS_POINTS } from './rates.ts';
import { roundHalfUp } from './units.ts';

/** `by_percentage`: 1000 is ten percent more, -1000 ten percent less. */
export type PriceChange =
  | { readonly kind: 'set'; readonly amount: number }
  | { readonly kind: 'by_amount'; readonly amount: number }
  | { readonly kind: 'by_percentage'; readonly bps: number };

/** The changed price, rounded half up; `null` when it would fall below zero. */
export function changePrice(price: Money, change: PriceChange): Money | null {
  switch (change.kind) {
    case 'set':
      return change.amount < 0 ? null : money(change.amount, price.currency);
    case 'by_amount': {
      const changed = addMoney(price, money(change.amount, price.currency));
      return changed.amount < 0 ? null : changed;
    }
    case 'by_percentage': {
      const factor = BASIS_POINTS + BigInt(change.bps);
      if (factor < 0n) return null;
      return moneyOf(roundHalfUp(BigInt(price.amount) * factor, BASIS_POINTS), price.currency);
    }
  }
}

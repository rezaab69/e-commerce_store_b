import type { Money } from '@sb/sdk/storefront';
import type { JSX } from 'react';

import { useShop } from './context.ts';
import { TEXT } from './text.ts';

/** As the API answers them: a discount and tax only where there is one. */
export function Totals({
  totals,
}: {
  readonly totals: {
    readonly subtotal: Money;
    readonly discountTotal: Money;
    readonly shippingTotal: Money | null;
    readonly taxTotal: Money;
    readonly total: Money;
    readonly taxesIncluded: boolean;
    readonly refunded?: Money;
  };
}): JSX.Element {
  const { money } = useShop();
  const rows = [
    [TEXT.subtotal, totals.subtotal],
    [TEXT.discount, totals.discountTotal.amount === 0 ? null : totals.discountTotal],
    [TEXT.shipping, totals.shippingTotal],
    [
      totals.taxesIncluded ? TEXT.taxIncluded : TEXT.tax,
      totals.taxTotal.amount === 0 ? null : totals.taxTotal,
    ],
    [TEXT.total, totals.total],
    [TEXT.refunded, (totals.refunded?.amount ?? 0) === 0 ? null : (totals.refunded ?? null)],
  ] as const;
  return (
    <dl className="totals">
      {rows.map(([name, amount]) =>
        amount === null ? null : (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{money(amount)}</dd>
          </div>
        ),
      )}
    </dl>
  );
}

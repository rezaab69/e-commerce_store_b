// The price a product card shows (API design §10.3): the lowest of its variants', so that cards,
// the price sort and the price filter of a collection agree. The former price shown next to it is
// the one of that same variant, and only when it is higher.

interface PricedVariant {
  readonly priceAmount: number;
  readonly compareAtAmount: number | null;
}

export interface ShownPrice {
  readonly amount: number;
  readonly compareAtAmount: number | null;
  readonly varies: boolean;
}

/** The former price of a variant, when it is one. */
export function formerPrice({ priceAmount, compareAtAmount }: PricedVariant): number | null {
  return compareAtAmount !== null && compareAtAmount > priceAmount ? compareAtAmount : null;
}

/** `null` for a product without variants. */
export function shownPrice(variants: readonly PricedVariant[]): ShownPrice | null {
  const [first, ...others] = variants;
  if (first === undefined) return null;
  // The first in the merchant's order among the cheapest.
  const lowest = others.reduce(
    (cheapest, variant) => (variant.priceAmount < cheapest.priceAmount ? variant : cheapest),
    first,
  );
  return {
    amount: lowest.priceAmount,
    compareAtAmount: formerPrice(lowest),
    varies: others.some(({ priceAmount }) => priceAmount !== first.priceAmount),
  };
}

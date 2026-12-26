// "Buy X, get Y" (DSC-004; commerce flows §9): how often the offer applies to a cart and which units
// it reduces. A unit counts once, as bought or as got. The offer applies as often as the cart has
// whole sets of `buyQuantity + getQuantity` units, and reduces the cheapest units it can, on equal
// prices those of the earlier line.
import type { Money } from '@sb/core';

/** The whole cart, or some of its lines. */
export type UnitPool = 'order' | { readonly lineIds: readonly string[] };

export interface BuyXGetY {
  readonly buy: UnitPool;
  readonly buyQuantity: number;
  readonly get: UnitPool;
  readonly getQuantity: number;
  /** How often it applies to one cart at most; `null`: as often as there are sets. */
  readonly maxApplications: number | null;
}

interface UnitLine {
  readonly id: string;
  readonly quantity: number;
  readonly unitPrice: Money;
}

const inPool = (pool: UnitPool, { id }: UnitLine) => pool === 'order' || pool.lineIds.includes(id);

const unitsOf = (lines: readonly UnitLine[]) =>
  lines.reduce((sum, { quantity }) => sum + quantity, 0);

/** The units got, by line; empty when the cart has no whole set. */
export function unitsGot(
  { buy, buyQuantity, get, getQuantity, maxApplications }: BuyXGetY,
  lines: readonly UnitLine[],
): ReadonlyMap<string, number> {
  const got = lines.filter((line) => inPool(get, line));
  const isBoth = (line: UnitLine) => inPool(buy, line);
  const both = unitsOf(got.filter(isBoth));
  const onlyBuy = unitsOf(lines.filter((line) => inPool(buy, line) && !inPool(get, line)));
  const onlyGet = unitsOf(got) - both;
  /** What `times` sets need of the units that are in both pools. */
  const fits = (times: number) =>
    Math.max(0, times * buyQuantity - onlyBuy) + Math.max(0, times * getQuantity - onlyGet) <= both;
  let times = Math.min(
    maxApplications ?? Number.MAX_SAFE_INTEGER,
    Math.floor((onlyBuy + both) / buyQuantity),
    Math.floor((onlyGet + both) / getQuantity),
  );
  // Fewer sets need no more units, so the largest number that fits is found by halving.
  let low = 0;
  while (low < times) {
    const middle = Math.ceil((low + times) / 2);
    if (fits(middle)) low = middle;
    else times = middle - 1;
  }
  // The units of both pools that need not count as bought.
  let spare = both - Math.max(0, times * buyQuantity - onlyBuy);
  let left = times * getQuantity;
  const units = new Map<string, number>();
  for (const line of got.toSorted((a, b) => a.unitPrice.amount - b.unitPrice.amount)) {
    const taken = Math.min(left, isBoth(line) ? Math.min(line.quantity, spare) : line.quantity);
    if (taken === 0) continue;
    units.set(line.id, taken);
    left -= taken;
    if (isBoth(line)) spare -= taken;
  }
  return units;
}

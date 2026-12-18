// Whole minor units on `bigint`, the arithmetic under `money.ts` and the totals engine: an amount
// times a rate can pass the largest exact `number`, but never loses a unit here.

/** `numerator / denominator` rounded half up to a whole number (commerce flows §2.2). */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n) {
    throw new RangeError('roundHalfUp takes a non-negative numerator and a positive denominator');
  }
  return (2n * numerator + denominator) / (2n * denominator);
}

export function sumUnits(values: readonly bigint[]): bigint {
  return values.reduce((left, right) => left + right, 0n);
}

/**
 * Splits `amount` across `items` by the largest-remainder method (commerce flows §2.2): each share
 * is the floor of its exact share by `weight`, and the units left over go one each to the shares
 * with the largest remainders, the earlier first on a tie. Returns each item with its share.
 *
 * @throws {RangeError} for a negative amount or weight, or an amount above zero with no weight.
 */
export function allocateBy<T>(
  amount: bigint,
  items: readonly T[],
  weight: (item: T) => bigint,
): { readonly item: T; share: bigint }[] {
  if (amount < 0n) throw new RangeError('Cannot allocate a negative amount');
  const weighted = items.map((item) => ({ item, weight: weight(item) }));
  if (weighted.some((entry) => entry.weight < 0n)) {
    throw new RangeError('Every weight must be a non-negative whole number');
  }
  const sum = sumUnits(weighted.map((entry) => entry.weight));
  if (sum === 0n && amount > 0n) {
    throw new RangeError('There is no weight to allocate the amount across');
  }
  const shares = weighted.map((entry) => ({
    item: entry.item,
    share: sum === 0n ? 0n : (amount * entry.weight) / sum,
    remainder: sum === 0n ? 0n : (amount * entry.weight) % sum,
  }));
  const leftover = amount - sumUnits(shares.map((entry) => entry.share));
  // `toSorted` is stable, so a tie keeps the earlier share first. The leftover is the sum of the
  // remainders over `sum`, so it is smaller than the number of shares.
  const largestFirst = shares.toSorted((left, right) =>
    left.remainder === right.remainder ? 0 : left.remainder > right.remainder ? -1 : 1,
  );
  for (const entry of largestFirst.slice(0, Number(leftover))) entry.share += 1n;
  return shares.map(({ item, share }) => ({ item, share }));
}

/** `allocateBy` for plain weights: the shares, in the order of the weights. */
export function allocateUnits(amount: bigint, weights: readonly bigint[]): bigint[] {
  return allocateBy(amount, weights, (weight) => weight).map((entry) => entry.share);
}

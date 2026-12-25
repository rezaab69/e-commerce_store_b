// Which of the discounts that apply to a cart apply together (DSC-003, DSC-005; commerce flows §9).
// Two combine when each allows the class of the other. The shopper's code comes first, since they
// asked for it; then the automatic discounts by priority, each joining when it combines with all
// that are in already. The outcome depends on nothing else, so the same cart always gets the same.
import type { Discount, DiscountClass } from './discount.ts';

function classOf({ value, target }: Pick<Discount, 'value' | 'target'>): DiscountClass {
  if (value.kind === 'free_shipping') return 'shipping';
  return value.kind === 'buy_x_get_y' || target.type !== 'order' ? 'product' : 'order';
}

type Combining = Pick<Discount, 'value' | 'target' | 'combinesWith'>;

function doCombine(one: Combining, other: Combining): boolean {
  return one.combinesWith.includes(classOf(other)) && other.combinesWith.includes(classOf(one));
}

/** Those of `candidates` that apply together, each before the ones after it. */
export function combined<T extends { readonly discount: Combining }>(
  candidates: readonly T[],
): readonly T[] {
  const chosen: T[] = [];
  for (const candidate of candidates) {
    if (chosen.every(({ discount }) => doCombine(discount, candidate.discount))) {
      chosen.push(candidate);
    }
  }
  return chosen;
}

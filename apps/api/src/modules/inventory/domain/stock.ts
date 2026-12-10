// The stock of a variant at a location and the one rule for changing what is on hand (commerce
// flows §6; INV-001 to INV-003; NFR-DATA-03). The adapter applies it to the level it holds locked,
// so concurrent changes are decided one after another on the current row.

/** The largest quantity on hand, either way, and the largest single change (the contract's). */
export const QUANTITY_MAX = 1_000_000_000;

/** Why staff adjusted stock; the contract and the table hold the same list. */
export const ADJUSTMENT_REASONS = [
  'correction',
  'received',
  'returned',
  'damaged',
  'theft_or_loss',
  'promotion',
  'other',
] as const;

export type AdjustmentReason = (typeof ADJUSTMENT_REASONS)[number];

/** What a sale does at zero stock: `deny` stops selling, `continue` keeps selling (INV-002). */
export type InventoryPolicy = 'deny' | 'continue';

export interface StockLevel {
  readonly onHand: number;
  readonly committed: number;
  readonly reserved: number;
}

/** Add `delta` to what is on hand, or set it to a counted `onHand`. */
export type StockChange =
  | { readonly kind: 'delta'; readonly delta: number }
  | { readonly kind: 'set'; readonly onHand: number };

type StockRefusal =
  | { readonly kind: 'insufficient_stock'; readonly available: number }
  | { readonly kind: 'out_of_range' };

export type StockOutcome =
  | {
      readonly ok: true;
      readonly value: { readonly level: StockLevel; readonly onHandDelta: number };
    }
  | { readonly ok: false; readonly error: StockRefusal };

/** What shoppers can buy: on hand, less what placed orders and open payments hold. */
export function availableOf(level: StockLevel): number {
  return level.onHand - level.committed - level.reserved;
}

/** Whether shoppers can buy a variant of which `available` units are available (P2.3.3). */
export function sellable(
  available: number,
  variant: { readonly tracked: boolean; readonly policy: InventoryPolicy },
): boolean {
  return !variant.tracked || variant.policy === 'continue' || available > 0;
}

/** Whether shoppers can buy the variant here (P2.3.3). */
export function availableForSale(
  level: StockLevel,
  variant: { readonly tracked: boolean; readonly policy: InventoryPolicy },
): boolean {
  return sellable(availableOf(level), variant);
}

/**
 * Applies `change`. A variant that stops selling may not lose stock that is committed or reserved:
 * a change that lowers what is on hand below that is refused. Stock may always arrive.
 */
export function applyStockChange(
  level: StockLevel,
  change: StockChange,
  policy: InventoryPolicy,
): StockOutcome {
  const onHand = change.kind === 'delta' ? level.onHand + change.delta : change.onHand;
  const onHandDelta = onHand - level.onHand;
  if (Math.abs(onHand) > QUANTITY_MAX) return { ok: false, error: { kind: 'out_of_range' } };
  const next = { ...level, onHand };
  if (policy === 'deny' && onHandDelta < 0 && availableOf(next) < 0) {
    return { ok: false, error: { kind: 'insufficient_stock', available: availableOf(level) } };
  }
  return { ok: true, value: { level: next, onHandDelta } };
}

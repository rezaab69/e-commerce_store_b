// The cart's rules (commerce flows §3; CRT-001, CRT-003, CRT-005): what a line may hold, whether it
// can be bought as it is, and what changed since the shopper last saw it. Pure: the use cases read
// the cart, the variants and their stock, and hand them here.
import {
  appError,
  type AppError,
  err,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

/** The most lines of a cart, units of a line, and properties of a line or attributes of a cart. */
export const CART_LIMITS = Object.freeze({ lines: 100, quantity: 9_999 });

export interface CartProperty {
  readonly name: string;
  readonly value: string;
}

/** A line as the cart keeps it. */
export interface CartLineRecord {
  readonly id: Uuid;
  readonly variantId: Uuid;
  readonly quantity: number;
  readonly properties: readonly CartProperty[];
  readonly position: number;
  /** The unit price the shopper last saw, in minor units. */
  readonly seenPriceAmount: number;
  readonly seenAvailable: boolean;
  readonly productTitle: string;
  readonly variantTitle: string;
  /** The unit price staff gave it, in the place of the catalog's (ORD-008). */
  readonly fixedPriceAmount: number | null;
  /** An item staff wrote, which the catalog does not have: its variant is the line's own id. */
  readonly custom: CustomItem | null;
}

export interface CustomItem {
  readonly requiresShipping: boolean;
  readonly taxable: boolean;
}

/** What the cart needs of a variant shoppers can buy now. */
export interface LiveVariant {
  readonly priceAmount: number;
  readonly title: string;
  readonly productTitle: string;
  readonly taxable: boolean;
}

/** How many units can be bought: `available` limits only when `limited`. */
export interface LiveStock {
  readonly available: number;
  readonly limited: boolean;
}

export type LineAvailability =
  | {
      readonly available: true;
      readonly reason: null;
      /** `null` when there is no limit. */
      readonly quantityAvailable: number | null;
    }
  | {
      readonly available: false;
      readonly reason: 'unavailable' | 'insufficient_stock';
      readonly quantityAvailable: number;
    };

/**
 * Whether `quantity` units can be bought: not when the variant is no longer sold (`undefined`),
 * nor beyond the stock of a variant that stops selling at zero.
 */
export function availabilityOf(
  quantity: number,
  variant: LiveVariant | undefined,
  stock: LiveStock | undefined,
): LineAvailability {
  if (variant === undefined || stock === undefined) {
    return { available: false, reason: 'unavailable', quantityAvailable: 0 };
  }
  if (!stock.limited) return { available: true, reason: null, quantityAvailable: null };
  if (quantity > stock.available) {
    return { available: false, reason: 'insufficient_stock', quantityAvailable: stock.available };
  }
  return { available: true, reason: null, quantityAvailable: stock.available };
}

/**
 * Whether a line may grow to `quantity` units (P4.2.3): the variant can be bought, and a variant
 * that stops selling has that many available. Asked only when a line grows; a smaller quantity is
 * always accepted, so a shopper can always reduce a line to what is left.
 */
export function checkQuantity(
  quantity: number,
  variant: LiveVariant | undefined,
  stock: LiveStock | undefined,
  path: string,
): Result<void, AppError> {
  if (quantity > CART_LIMITS.quantity) {
    return err(
      validationError([
        {
          path,
          code: 'too_big',
          message: `A line holds at most ${String(CART_LIMITS.quantity)} units.`,
        },
      ]),
    );
  }
  const availability = availabilityOf(quantity, variant, stock);
  if (availability.reason === 'unavailable') {
    return err(
      validationError([
        { path, code: 'unavailable', message: 'This product is not available for sale.' },
      ]),
    );
  }
  if (availability.reason === 'insufficient_stock') {
    return err(
      appError('insufficient_stock', 'Not that many units are available.', {
        meta: { available: availability.quantityAvailable },
      }),
    );
  }
  return ok(undefined);
}

/** A cart that already has as many lines as it may cannot take a new one. */
export function checkLineCount(lines: number): Result<void, AppError> {
  if (lines < CART_LIMITS.lines) return ok(undefined);
  return err(
    validationError([
      {
        path: 'lines',
        code: 'too_big',
        message: `A cart holds at most ${String(CART_LIMITS.lines)} lines.`,
      },
    ]),
  );
}

/** Whether two lines' properties are the same, whatever their order. */
export function sameProperties(
  left: readonly CartProperty[],
  right: readonly CartProperty[],
): boolean {
  if (left.length !== right.length) return false;
  const values = new Map(left.map(({ name, value }) => [name, value]));
  return right.every(({ name, value }) => values.get(name) === value);
}

/** The line an added line joins: the same variant with the same properties. */
export function matchingLine<T extends Pick<CartLineRecord, 'variantId' | 'properties'>>(
  lines: readonly T[],
  variantId: Uuid,
  properties: readonly CartProperty[],
): T | undefined {
  return lines.find(
    (line) => line.variantId === variantId && sameProperties(line.properties, properties),
  );
}

/**
 * The lines of the shopper's one cart after signing in (CRT-004): those of this device first, then
 * what the carts left on other devices add. The same variant with the same properties holds the
 * larger quantity, not the sum: both carts are what the shopper wanted once. A line for which the
 * cart has no room left is dropped. Answers what to change in the kept cart.
 */
export function mergeLines(
  kept: readonly CartLineRecord[],
  others: readonly CartLineRecord[],
): {
  readonly raised: readonly { readonly id: Uuid; readonly quantity: number }[];
  readonly added: readonly CartLineRecord[];
} {
  const merged = [...kept];
  const raised = new Map<Uuid, number>();
  const added = new Map<Uuid, CartLineRecord>();
  let position = kept.reduce((last, line) => Math.max(last, line.position + 1), 0);
  for (const line of others) {
    const twin = matchingLine(merged, line.variantId, line.properties);
    if (twin === undefined) {
      if (merged.length >= CART_LIMITS.lines) continue;
      const moved = { ...line, position };
      position += 1;
      merged.push(moved);
      added.set(line.id, moved);
    } else if (line.quantity > twin.quantity) {
      const grown = { ...twin, quantity: line.quantity };
      merged[merged.indexOf(twin)] = grown;
      if (added.has(twin.id)) added.set(twin.id, grown);
      else raised.set(twin.id, line.quantity);
    }
  }
  return {
    raised: [...raised].map(([id, quantity]) => ({ id, quantity })),
    added: [...added.values()],
  };
}

export type CartNotice =
  | {
      readonly code: 'price_changed';
      readonly lineId: Uuid;
      readonly previousAmount: number;
      readonly amount: number;
    }
  | {
      readonly code: 'availability_changed';
      readonly lineId: Uuid;
      readonly availability: LineAvailability;
    };

/** What the shopper sees of a line now, to keep as what they last saw. */
export interface SeenLine {
  readonly lineId: Uuid;
  readonly seenPriceAmount: number;
  readonly seenAvailable: boolean;
  readonly productTitle: string;
  readonly variantTitle: string;
}

/** A line with its variant and stock now. */
export interface LiveLine {
  readonly line: CartLineRecord;
  readonly variant: LiveVariant | undefined;
  readonly availability: LineAvailability;
}

/**
 * What changed since the shopper last saw each line (CRT-003), and what to keep as seen now. A
 * price is compared only while the variant is sold; a line no longer sold keeps its last price.
 * Lines whose seen state is unchanged need no write.
 */
export function noticesOf(lines: readonly LiveLine[]): {
  readonly notices: readonly CartNotice[];
  readonly seen: readonly SeenLine[];
} {
  const notices: CartNotice[] = [];
  const seen: SeenLine[] = [];
  for (const { line, variant, availability } of lines) {
    const price = variant?.priceAmount ?? line.seenPriceAmount;
    if (price !== line.seenPriceAmount) {
      notices.push({
        code: 'price_changed',
        lineId: line.id,
        previousAmount: line.seenPriceAmount,
        amount: price,
      });
    }
    if (availability.available !== line.seenAvailable) {
      notices.push({ code: 'availability_changed', lineId: line.id, availability });
    }
    const productTitle = variant?.productTitle ?? line.productTitle;
    const variantTitle = variant?.title ?? line.variantTitle;
    if (
      price !== line.seenPriceAmount ||
      availability.available !== line.seenAvailable ||
      productTitle !== line.productTitle ||
      variantTitle !== line.variantTitle
    ) {
      seen.push({
        lineId: line.id,
        seenPriceAmount: price,
        seenAvailable: availability.available,
        productTitle,
        variantTitle,
      });
    }
  }
  return { notices, seen };
}

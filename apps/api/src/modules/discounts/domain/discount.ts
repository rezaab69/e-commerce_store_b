// The rules of discounts (DSC-001 to DSC-005; commerce flows §9): which discounts can exist, and
// whether one applies to a cart and to which of its lines. Pure: the use cases read the discount,
// its uses, the collections of the cart's products and the cart's value, and hand them here. How much
// it takes off is computed by the totals engine, from what `application/pricing.ts` makes of it.
import {
  appError,
  type AppError,
  type CurrencyCode,
  type FieldIssue,
  money,
  type Money,
  type Uuid,
} from '@sb/core';

/** Where a discount applies: on products, on the order, on shipping. */
export type DiscountClass = 'product' | 'order' | 'shipping';

export type SimpleValue =
  | { readonly kind: 'percentage'; readonly percentageBps: number }
  /** In minor units of the store's currency. */
  | { readonly kind: 'fixed_amount'; readonly amount: number }
  | { readonly kind: 'free_shipping' };

/** "Buy X, get Y" (DSC-004): the discount's target is what counts as bought. */
export interface Offer {
  readonly buyQuantity: number;
  readonly getQuantity: number;
  readonly get: DiscountTarget;
  readonly maxUsesPerOrder: number | null;
}

export type DiscountValue =
  | SimpleValue
  /** The percentage is off each unit got. */
  | (Offer & { readonly kind: 'buy_x_get_y'; readonly percentageBps: number });

export type DiscountTarget =
  | { readonly type: 'order' }
  | { readonly type: 'products' | 'collections'; readonly ids: readonly Uuid[] };

/** Whom it is for; `segments` and `customers` need a customer who has signed in. */
export type Eligibility =
  | { readonly type: 'everyone' }
  | { readonly type: 'segments' | 'customers'; readonly ids: readonly Uuid[] };

export interface DiscountFields {
  /** Empty for an automatic discount, and for one given by unique codes. */
  readonly code: string;
  /** Given by the codes of its batches, each once (DSC-007). */
  readonly uniqueCodes: boolean;
  readonly title: string;
  readonly value: DiscountValue;
  readonly target: DiscountTarget;
  readonly minSubtotalAmount: number | null;
  readonly minQuantity: number | null;
  readonly usageLimit: number | null;
  readonly usageLimitPerCustomer: number | null;
  readonly startsAt: Date;
  /** The first moment it no longer applies. */
  readonly endsAt: Date | null;
  readonly enabled: boolean;
  /** Automatic discounts are tried from the lowest number on. */
  readonly priority: number;
  readonly combinesWith: readonly DiscountClass[];
  readonly eligibility: Eligibility;
}

/** One that applies without a code (DSC-003). */
export const isAutomatic = ({
  code,
  uniqueCodes,
}: Pick<DiscountFields, 'code' | 'uniqueCodes'>): boolean => code === '' && !uniqueCodes;

export interface Discount extends DiscountFields {
  readonly id: Uuid;
  readonly usedCount: number;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export type DiscountState = 'active' | 'scheduled' | 'expired' | 'disabled';

export function stateOf(
  { enabled, startsAt, endsAt }: Pick<Discount, 'enabled' | 'startsAt' | 'endsAt'>,
  now: Date,
): DiscountState {
  if (!enabled) return 'disabled';
  if (now.getTime() < startsAt.getTime()) return 'scheduled';
  if (endsAt !== null && now.getTime() >= endsAt.getTime()) return 'expired';
  return 'active';
}

/** The value and the offer that a discount's value is made of; no offer in an ordinary one. */
export function partsOf(value: DiscountValue): {
  readonly simple: SimpleValue;
  readonly offer: Offer | null;
} {
  if (value.kind !== 'buy_x_get_y') return { simple: value, offer: null };
  const { percentageBps, buyQuantity, getQuantity, get, maxUsesPerOrder } = value;
  return {
    simple: { kind: 'percentage', percentageBps },
    offer: { buyQuantity, getQuantity, get, maxUsesPerOrder },
  };
}

/** The value made of both, or `null` where an offer comes without a percentage. */
export function valueOfParts(simple: SimpleValue, offer: Offer | null): DiscountValue | null {
  if (offer === null) return simple;
  return simple.kind === 'percentage'
    ? { ...offer, kind: 'buy_x_get_y', percentageBps: simple.percentageBps }
    : null;
}

/** What the fields say that no discount can be. */
export function discountIssues({
  code,
  uniqueCodes,
  title,
  value,
  target,
  startsAt,
  endsAt,
}: DiscountFields): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (code === '' && title === '') {
    issues.push({
      path: 'title',
      code: 'required',
      message: 'A discount without a code of its own needs a title, which shoppers read.',
    });
  }
  if (uniqueCodes && code !== '') {
    issues.push({
      path: 'code',
      code: 'not_supported',
      message: 'A discount with unique codes has none of its own.',
    });
  }
  if (value.kind === 'free_shipping' && target.type !== 'order') {
    issues.push({
      path: 'target',
      code: 'not_supported',
      message: 'Free shipping applies to the whole order.',
    });
  }
  if (endsAt !== null && endsAt.getTime() <= startsAt.getTime()) {
    issues.push({
      path: 'endsAt',
      code: 'invalid_range',
      message: 'The end must be after the start.',
    });
  }
  return issues;
}

/** A cart as discounts see it: the lines shoppers can still buy, and who is buying. */
export interface Basket {
  readonly cartId: Uuid;
  readonly customerId: Uuid | null;
  /** Known once the checkout captured it. */
  readonly email: string | null;
  readonly currency: CurrencyCode;
  readonly lines: readonly BasketLine[];
}

interface BasketLine {
  readonly id: Uuid;
  readonly productId: Uuid;
  readonly quantity: number;
  readonly unitPrice: Money;
}

/** How often others have used it: the basket's own use never stands in its way. */
export interface DiscountUse {
  readonly total: number;
  /** By the basket's customer or email, in other carts. */
  readonly byCustomer: number;
}

export type DiscountRefusal =
  | {
      readonly reason:
        | 'not_found'
        | 'not_active'
        | 'not_started'
        | 'expired'
        | 'usage_limit_reached'
        | 'customer_limit_reached'
        | 'no_eligible_items'
        | 'sign_in_needed'
        | 'not_eligible'
        | 'items_missing'
        | 'not_combinable'
        | 'better_discount';
    }
  | { readonly reason: 'minimum_subtotal'; readonly minimum: Money }
  | { readonly reason: 'minimum_quantity'; readonly minimum: number };

/** The whole order, or some of its lines. */
export type LinePool = 'order' | { readonly lineIds: readonly Uuid[] };

export type DiscountEvaluation =
  /** With the lines it reduces, or the whole order; for "buy X, get Y", those bought and those got. */
  | { readonly applicable: true; readonly target: LinePool; readonly get?: LinePool }
  | { readonly applicable: false; readonly refusal: DiscountRefusal };

const TIMING_REFUSAL = {
  disabled: 'not_active',
  scheduled: 'not_started',
  expired: 'expired',
} as const;

function reached(limit: number | null, used: number): boolean {
  return limit !== null && used >= limit;
}

/** The lines the discount targets; `collections` are those of each product that it names. */
function eligibleLines(
  target: DiscountTarget,
  lines: readonly BasketLine[],
  collections: ReadonlyMap<Uuid, ReadonlySet<Uuid>>,
): readonly BasketLine[] {
  if (target.type === 'order') return lines;
  const ids = new Set(target.ids);
  return lines.filter(({ productId }) =>
    target.type === 'products'
      ? ids.has(productId)
      : [...(collections.get(productId) ?? [])].some((id) => ids.has(id)),
  );
}

const poolOf = (target: DiscountTarget, lines: readonly BasketLine[]): LinePool =>
  target.type === 'order' ? 'order' : { lineIds: lines.map(({ id }) => id) };

/**
 * Whether the discount applies to the basket now (commerce flows §9), and to which lines.
 * The minimums are of the whole cart before discounts, whatever the discount targets
 * (DSC-002: "minimum order value or quantity").
 */
export function evaluateDiscount(
  discount: Discount | null,
  basket: Basket,
  {
    use,
    collections,
    subtotal,
    isMember,
    isOfferMet,
    now,
  }: {
    readonly use: DiscountUse;
    /** Whether the basket's customer is one the discount is for, or in a segment it is for. */
    readonly isMember: boolean;
    /** Whether the basket holds a whole set of an offer: what is bought and what is got. */
    readonly isOfferMet: (offer: Offer, bought: LinePool, got: LinePool) => boolean;
    /** Of every line, before discounts. */
    readonly subtotal: Money;
    readonly collections: ReadonlyMap<Uuid, ReadonlySet<Uuid>>;
    readonly now: Date;
  },
): DiscountEvaluation {
  const refused = (refusal: DiscountRefusal) => ({ applicable: false, refusal }) as const;
  if (discount === null) return refused({ reason: 'not_found' });
  const state = stateOf(discount, now);
  if (state !== 'active') return refused({ reason: TIMING_REFUSAL[state] });
  if (reached(discount.usageLimit, use.total)) return refused({ reason: 'usage_limit_reached' });
  if (reached(discount.usageLimitPerCustomer, use.byCustomer)) {
    return refused({ reason: 'customer_limit_reached' });
  }
  if (discount.eligibility.type !== 'everyone' && !isMember) {
    return refused({ reason: basket.customerId === null ? 'sign_in_needed' : 'not_eligible' });
  }
  const { currency, lines } = basket;
  const eligible = eligibleLines(discount.target, lines, collections);
  if (eligible.length === 0) return refused({ reason: 'no_eligible_items' });
  const { minSubtotalAmount } = discount;
  if (minSubtotalAmount !== null && subtotal.amount < minSubtotalAmount) {
    return refused({ reason: 'minimum_subtotal', minimum: money(minSubtotalAmount, currency) });
  }
  const { minQuantity } = discount;
  if (
    minQuantity !== null &&
    lines.reduce((sum, { quantity }) => sum + quantity, 0) < minQuantity
  ) {
    return refused({ reason: 'minimum_quantity', minimum: minQuantity });
  }
  const target = poolOf(discount.target, eligible);
  if (discount.value.kind !== 'buy_x_get_y') return { applicable: true, target };
  const { value } = discount;
  const get = poolOf(value.get, eligibleLines(value.get, lines, collections));
  return isOfferMet(value, target, get)
    ? { applicable: true, target, get }
    : refused({ reason: 'items_missing' });
}

const REFUSAL_MESSAGE: Readonly<Record<DiscountRefusal['reason'], string>> = {
  not_found: 'This store has no such discount code.',
  not_active: 'This discount code is not active.',
  not_started: 'This discount code cannot be used yet.',
  expired: 'This discount code has expired.',
  usage_limit_reached: 'This discount code has been used up.',
  customer_limit_reached: 'This customer has used this discount code as often as it allows.',
  no_eligible_items: 'This discount code does not apply to anything in the cart.',
  minimum_subtotal: 'The items in the cart are worth less than this discount code needs.',
  minimum_quantity: 'The cart holds fewer items than this discount code needs.',
  sign_in_needed: 'This discount code is for certain customers, who need to sign in.',
  not_eligible: 'This discount code is for other customers.',
  items_missing: 'The cart does not hold everything this offer needs.',
  not_combinable: 'This discount code does not combine with the others of the cart.',
  better_discount: 'The cart already has a better discount, which this code does not combine with.',
};

/** The refusal as the API answers it: `discount_not_applicable`, with the reason in `meta`. */
export function refusalError(refusal: DiscountRefusal): AppError {
  const { reason } = refusal;
  const message = REFUSAL_MESSAGE[reason];
  return appError('discount_not_applicable', message, {
    issues: [{ path: 'code', code: reason, message }],
    meta: {
      reason,
      ...(refusal.reason === 'minimum_subtotal' ? { minimumAmount: refusal.minimum.amount } : {}),
      ...(refusal.reason === 'minimum_quantity' ? { minimumQuantity: refusal.minimum } : {}),
    },
  });
}

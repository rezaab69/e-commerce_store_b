// The rules of discount codes (DSC-001, DSC-002; commerce flows §9): which discounts can exist, and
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

export type DiscountValue =
  | { readonly kind: 'percentage'; readonly percentageBps: number }
  /** In minor units of the store's currency. */
  | { readonly kind: 'fixed_amount'; readonly amount: number }
  | { readonly kind: 'free_shipping' };

export type DiscountTarget =
  | { readonly type: 'order' }
  | { readonly type: 'products' | 'collections'; readonly ids: readonly Uuid[] };

export interface DiscountFields {
  readonly code: string;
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
}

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

/** What the fields say that no discount can be. */
export function discountIssues({
  value,
  target,
  startsAt,
  endsAt,
}: DiscountFields): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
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
        | 'no_eligible_items';
    }
  | { readonly reason: 'minimum_subtotal'; readonly minimum: Money }
  | { readonly reason: 'minimum_quantity'; readonly minimum: number };

export type DiscountEvaluation =
  /** With the lines it reduces, or the whole order. */
  | { readonly applicable: true; readonly target: 'order' | { readonly lineIds: readonly Uuid[] } }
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

/**
 * Whether the discount applies to the basket now (commerce flows §9), and to which lines. The minimums are of the whole cart before discounts, whatever the discount targets
 * (DSC-002: "minimum order value or quantity").
 */
export function evaluateDiscount(
  discount: Discount | null,
  basket: Basket,
  {
    use,
    collections,
    subtotal,
    now,
  }: {
    readonly use: DiscountUse;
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
  return {
    applicable: true,
    target: discount.target.type === 'order' ? 'order' : { lineIds: eligible.map(({ id }) => id) },
  };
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

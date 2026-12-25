// A cart as the store's host shows it (P4.2.4): the API's cart with every amount formatted and
// every sentence written in the store's language, so that the browser does neither.
import { type Cart, type CartNotice, DISCOUNT_REFUSALS, type Problem } from '@sb/contracts';
import type { Formatters } from '@sb/i18n';
import type {
  CartNoticeText,
  ShownCart,
  ShownCartDiscountCode,
  ShownCartLine,
} from '@sb/theme-sdk/runtime';
import type { z } from 'zod';

import type { Translator } from '../i18n.ts';
import { moneyOf, previewPath, thumbnailOf } from '../render/suggest.ts';

type CartBody = z.output<typeof Cart>;
type LineBody = CartBody['lines'][number];
type DiscountBody = CartBody['discounts'][number];

export interface CartText {
  readonly formatters: Formatters;
  readonly t: Translator;
  /** From a page in preview: links keep the shopper on the draft. */
  readonly previewToken: string | null;
  /** The most units a line holds, when stock sets no lower limit. */
  readonly lineMax: number;
}

/** A line's link: its product with its variant chosen. */
function hrefOf({ productHandle, variantId }: LineBody, previewToken: string | null) {
  if (productHandle === null) return null;
  const path = previewPath(`/products/${encodeURIComponent(productHandle)}`, previewToken);
  return `${path}${path.includes('?') ? '&' : '?'}variant=${encodeURIComponent(variantId)}`;
}

function problemOf({ availability }: LineBody, t: Translator): string | null {
  if (availability.available) return null;
  if (availability.reason === 'unavailable') return t('storefront.cart.noLongerSold');
  const count = Math.max(0, availability.quantityAvailable ?? 0);
  return count === 0 ? t('storefront.cart.soldOut') : t('storefront.cart.onlyLeft', { count });
}

function maxOf({ availability }: LineBody, lineMax: number): number {
  if (availability.reason === 'unavailable') return 0;
  return Math.min(lineMax, Math.max(0, availability.quantityAvailable ?? lineMax));
}

function shownLine(line: LineBody, text: CartText): ShownCartLine {
  const { formatters, t, previewToken, lineMax } = text;
  const amount = (value: LineBody['total']) => formatters.money(moneyOf(value));
  const former = line.compareAtPrice;
  return {
    id: line.id,
    title: line.productTitle,
    // A product without options has one variant, whose title says nothing.
    variant: line.options.length === 0 ? null : line.variantTitle,
    href: hrefOf(line, previewToken),
    image: thumbnailOf(line.image),
    properties: line.properties,
    quantity: line.quantity,
    maxQuantity: maxOf(line, lineMax),
    unitPrice: amount(line.unitPrice),
    compareAtPrice:
      former !== null && former.amount > line.unitPrice.amount ? amount(former) : null,
    // Before discounts and tax, which have rows of their own: the lines add up to the subtotal.
    total: amount(line.subtotal),
    problem: problemOf(line, t),
  };
}

function noticeText(
  notice: z.output<typeof CartNotice>,
  lines: readonly LineBody[],
  { formatters, t }: CartText,
): CartNoticeText | null {
  const { lineId } = notice;
  const line = lines.find(({ id }) => id === lineId);
  if (line === undefined) return null;
  const product = line.productTitle;
  if (notice.code === 'price_changed') {
    return {
      lineId,
      text: t('storefront.cart.priceChanged', {
        product,
        previous: formatters.money(moneyOf(notice.previousPrice)),
        price: formatters.money(moneyOf(notice.price)),
      }),
    };
  }
  const { available, reason, quantityAvailable } = notice.availability;
  if (available) return { lineId, text: t('storefront.cart.backInStock', { product }) };
  return {
    lineId,
    text:
      reason === 'unavailable'
        ? t('storefront.cart.noLongerSoldNotice', { product })
        : t('storefront.cart.onlyLeftNotice', {
            product,
            count: Math.max(0, quantityAvailable ?? 0),
          }),
  };
}

/** Why a discount code does not apply: the reason, and the minimum it asks for. */
function discountProblem(
  reason: DiscountBody['reason'],
  minimum: { readonly subtotal: LineBody['total'] | null; readonly quantity: number | null },
  { formatters, t }: CartText,
): string {
  switch (reason) {
    case 'not_active':
      return t('storefront.cart.discount.notActive');
    case 'not_started':
      return t('storefront.cart.discount.notStarted');
    case 'expired':
      return t('storefront.cart.discount.expired');
    case 'usage_limit_reached':
      return t('storefront.cart.discount.usageLimitReached');
    case 'customer_limit_reached':
      return t('storefront.cart.discount.customerLimitReached');
    case 'no_eligible_items':
      return t('storefront.cart.discount.noEligibleItems');
    case 'minimum_subtotal':
      return minimum.subtotal === null
        ? t('storefront.cart.discount.notApplicable')
        : t('storefront.cart.discount.minimumSubtotal', {
            amount: formatters.money(moneyOf(minimum.subtotal)),
          });
    case 'minimum_quantity':
      return minimum.quantity === null
        ? t('storefront.cart.discount.notApplicable')
        : t('storefront.cart.discount.minimumQuantity', { count: minimum.quantity });
    case 'sign_in_needed':
      return t('storefront.cart.discount.signInNeeded');
    case 'not_eligible':
      return t('storefront.cart.discount.notEligible');
    case 'items_missing':
      return t('storefront.cart.discount.itemsMissing');
    case 'not_combinable':
      return t('storefront.cart.discount.notCombinable');
    case 'better_discount':
      return t('storefront.cart.discount.betterDiscount');
    case 'not_found':
      return t('storefront.cart.discount.notFound');
    case null:
      return t('storefront.cart.discount.notApplicable');
  }
}

/** What a discount does, as "$5.00 off". */
function effectOf(
  { kind, amount }: Pick<DiscountBody, 'amount' | 'kind'>,
  { formatters, t }: CartText,
): string {
  return kind === 'free_shipping'
    ? t('storefront.cart.discount.freeShipping')
    : t('storefront.cart.discount.amountOff', { amount: formatters.money(moneyOf(amount)) });
}

function shownDiscount(discount: DiscountBody, text: CartText): ShownCartDiscountCode {
  const { code, title, applicable, reason } = discount;
  const minimum = { subtotal: discount.minimumSubtotal, quantity: discount.minimumQuantity };
  return {
    code,
    title: title === '' ? null : title,
    effect: applicable ? effectOf(discount, text) : null,
    problem: applicable ? null : discountProblem(reason, minimum, text),
  };
}

export function shownCart(cart: CartBody, text: CartText): ShownCart {
  const { formatters, t } = text;
  const { totals } = cart;
  // Two notices of one line, a price and its stock, are one text: the browser keeps one per line.
  const notices = new Map<string, string>();
  for (const notice of cart.notices) {
    const said = noticeText(notice, cart.lines, text);
    if (said === null) continue;
    const before = notices.get(said.lineId);
    notices.set(said.lineId, before === undefined ? said.text : `${before} ${said.text}`);
  }
  return {
    lines: cart.lines.map((line) => shownLine(line, text)),
    itemCount: cart.itemCount,
    subtotal: formatters.money(moneyOf(totals.subtotal)),
    discount:
      totals.discountTotal.amount === 0 ? null : formatters.money(moneyOf(totals.discountTotal)),
    discountCodes: cart.discounts.map((discount) => shownDiscount(discount, text)),
    automaticDiscounts: cart.automaticDiscounts.map((discount) => ({
      title: discount.title,
      effect: effectOf(discount, text),
    })),
    total: formatters.money(moneyOf(totals.total)),
    taxesIncluded: totals.taxesIncluded,
    isPrepared: cart.isPrepared,
    note: cart.note ?? '',
    checkoutReady: cart.checkoutReady,
    announcement: t('storefront.cart.items', { count: cart.itemCount }),
    notices: [...notices].map(([lineId, said]) => ({ lineId, text: said })),
  };
}

/** The cart of a shopper who has none yet. */
export function emptyCart(currency: string, { formatters, t }: CartText): ShownCart {
  const nothing = formatters.money(moneyOf({ amount: 0, currency }));
  return {
    lines: [],
    itemCount: 0,
    subtotal: nothing,
    discount: null,
    discountCodes: [],
    automaticDiscounts: [],
    total: nothing,
    taxesIncluded: false,
    isPrepared: false,
    note: '',
    checkoutReady: false,
    announcement: t('storefront.cart.items', { count: 0 }),
    notices: [],
  };
}

function invalidText(errors: Problem['errors'], t: Translator): string {
  const codes = new Set(errors.map(({ code }) => code));
  if (codes.has('unavailable')) return t('storefront.cart.refusedUnavailable');
  return codes.has('too_big') ? t('storefront.cart.refusedTooMany') : t('storefront.cart.failed');
}

/** Why the API refused a discount code; its minimum is in the cart's `currency`. */
function refusedDiscount({ meta }: Problem, currency: string, text: CartText): string {
  const { minimumAmount: amount, minimumQuantity: quantity } = meta;
  const minimum = {
    subtotal: typeof amount === 'number' ? { amount, currency } : null,
    quantity: typeof quantity === 'number' ? quantity : null,
  };
  const reason = DISCOUNT_REFUSALS.find((known) => known === meta.reason) ?? null;
  return discountProblem(reason, minimum, text);
}

/** Why the API refused a change of a cart in `currency`, for the shopper. */
export function refusalText(problem: Problem | null, currency: string, text: CartText): string {
  const { t } = text;
  if (problem?.code === 'discount_not_applicable') return refusedDiscount(problem, currency, text);
  if (problem?.code === 'insufficient_stock') {
    const { available } = problem.meta;
    const count = typeof available === 'number' ? Math.max(0, available) : 0;
    return t('storefront.cart.refusedStock', { count });
  }
  if (problem?.code === 'validation_error') return invalidText(problem.errors, t);
  if (problem?.code === 'cart_locked') return t('storefront.cart.refusedPaying');
  if (problem?.code === 'rate_limited') return t('storefront.cart.refusedBusy');
  return t('storefront.cart.failed');
}

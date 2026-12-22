// The cart's bodies (API design §10.3): money in the cart's currency, identifiers as TypeIDs, a
// line's image from the media library.
import type { getCart, RouteReplyBody } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Money, type Uuid } from '@sb/core';

import { type MediaView, storefrontImageOf } from '../../media/index.ts';
import type { CartDiscountView, CartView } from '../application/carts.ts';
import type { CartNotice, LineAvailability } from '../domain/cart.ts';

type CartBody = RouteReplyBody<typeof getCart, 200>;
type MoneyBody = CartBody['totals']['total'];

function moneyBody({ amount, currency }: Money): MoneyBody {
  return { amount, currency };
}

function availabilityBody(
  availability: LineAvailability,
): CartBody['lines'][number]['availability'] {
  return {
    available: availability.available,
    reason: availability.reason,
    quantityAvailable: availability.quantityAvailable,
  };
}

function noticeBody(notice: CartNotice, currency: string): CartBody['notices'][number] {
  const lineId = encodeTypeId(ID_PREFIXES.cartLine, notice.lineId);
  if (notice.code === 'availability_changed') {
    return { code: notice.code, lineId, availability: availabilityBody(notice.availability) };
  }
  return {
    code: notice.code,
    lineId,
    previousPrice: { amount: notice.previousAmount, currency },
    price: { amount: notice.amount, currency },
  };
}

function discountBody({
  code,
  title,
  kind,
  refusal,
  amount,
}: CartDiscountView): CartBody['discounts'][number] {
  return {
    code,
    title,
    kind,
    applicable: refusal === null,
    reason: refusal?.reason ?? null,
    minimumSubtotal: refusal?.reason === 'minimum_subtotal' ? moneyBody(refusal.minimum) : null,
    minimumQuantity: refusal?.reason === 'minimum_quantity' ? refusal.minimum : null,
    amount: moneyBody(amount),
  };
}

/** The image ids a cart's lines show, to read from the media library. */
export function imageIdsOf(view: CartView): readonly Uuid[] {
  return [
    ...new Set(view.lines.flatMap(({ variant }) => (variant?.imageId ? [variant.imageId] : []))),
  ];
}

export function cartBody(view: CartView, images: ReadonlyMap<Uuid, MediaView>): CartBody {
  const { cart, totals } = view;
  const currency = cart.currencyCode;
  const lines = view.lines.map(({ line, variant, availability, amounts }) => {
    const former = variant?.compareAtAmount ?? null;
    const image = variant?.imageId ? (images.get(variant.imageId) ?? null) : null;
    return {
      id: encodeTypeId(ID_PREFIXES.cartLine, line.id),
      quantity: line.quantity,
      properties: line.properties.map(({ name, value }) => ({ name, value })),
      variantId: encodeTypeId(ID_PREFIXES.variant, line.variantId),
      productHandle: variant?.productHandle ?? null,
      productTitle: variant?.productTitle ?? line.productTitle,
      variantTitle: variant?.title ?? line.variantTitle,
      sku: variant?.sku ?? null,
      options: [...(variant?.optionValues ?? [])],
      image: storefrontImageOf(image),
      unitPrice: moneyBody(amounts.unitPrice),
      compareAtPrice:
        former !== null && former > amounts.unitPrice.amount ? { amount: former, currency } : null,
      subtotal: moneyBody(amounts.subtotal),
      discount: moneyBody(amounts.discount),
      total: moneyBody(amounts.total),
      availability: availabilityBody(availability),
    };
  });
  return {
    id: encodeTypeId(ID_PREFIXES.cart, cart.id),
    status: cart.status === 'expired' ? 'active' : cart.status,
    currency,
    note: cart.note,
    attributes: cart.attributes.map(({ name, value }) => ({ name, value })),
    lines,
    itemCount: view.lines.reduce((sum, { line }) => sum + line.quantity, 0),
    discounts: view.discounts.map(discountBody),
    totals: {
      subtotal: moneyBody(totals.subtotal),
      discountTotal: moneyBody(totals.discountTotal),
      // No rate is chosen before checkout (P4-WP7).
      shippingTotal: null,
      taxTotal: moneyBody(totals.taxTotal),
      total: moneyBody(totals.total),
      taxesIncluded: totals.taxesIncluded,
      calculationVersion: totals.calculationVersion,
    },
    notices: view.notices.map((notice) => noticeBody(notice, currency)),
    checkoutReady:
      view.lines.length > 0 && view.lines.every(({ availability }) => availability.available),
    version: cart.version,
    updatedAt: cart.updatedAt.toISOString(),
    expiresAt: cart.expiresAt.toISOString(),
  };
}

// How an order's payment and delivery stand, in the shopper's words: on its page and in the list of
// their account.
import type { StorefrontOrder } from '@sb/contracts';
import type { z } from 'zod';

import type { Translator } from '../i18n.ts';

type OrderStatuses = Pick<
  z.output<typeof StorefrontOrder>,
  'status' | 'financialStatus' | 'fulfillmentStatus'
>;

const PAYMENT_TEXT = {
  pending: 'storefront.order.paymentPending',
  authorized: 'storefront.order.paymentAuthorized',
  paid: 'storefront.order.paymentPaid',
  partially_refunded: 'storefront.order.paymentPartiallyRefunded',
  refunded: 'storefront.order.paymentRefunded',
  voided: 'storefront.order.paymentVoided',
} as const;

const FULFILLMENT_TEXT = {
  unfulfilled: 'storefront.order.unfulfilled',
  partially_fulfilled: 'storefront.order.partiallyFulfilled',
  fulfilled: 'storefront.order.fulfilled',
  not_required: 'storefront.order.notRequired',
} as const;

export function paymentText(t: Translator, order: OrderStatuses): string {
  return t(PAYMENT_TEXT[order.financialStatus]);
}

/** `null` for an order cancelled before any of it was sent: nothing is being prepared any more. */
export function deliveryText(
  t: Translator,
  { status, fulfillmentStatus }: OrderStatuses,
): string | null {
  const sent = fulfillmentStatus === 'fulfilled' || fulfillmentStatus === 'partially_fulfilled';
  return status === 'cancelled' && !sent ? null : t(FULFILLMENT_TEXT[fulfillmentStatus]);
}

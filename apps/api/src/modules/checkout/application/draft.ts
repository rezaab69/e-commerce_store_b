// The order a cart would become (P4.7.1; commerce flows §3, §4): whether the shopper has given what
// the store asks for, and the draft, frozen with the totals they see. Pure.
import {
  type AppError,
  appError,
  err,
  type FieldIssue,
  type Money,
  moneyEquals,
  ok,
  type Result,
  validationError,
} from '@sb/core';

import type { CartView } from '../../cart/index.ts';
import type { OrderDraft } from '../../orders/index.ts';
import type { PaymentMethod } from '../../payments/index.ts';
import type { GetCheckoutSettings } from '../../tenancy/index.ts';

type CheckoutSettings = Awaited<ReturnType<GetCheckoutSettings['execute']>>;

export interface Agreement {
  readonly termsAccepted: boolean;
  /** The total the shopper was shown, where the client says. */
  readonly expectedTotal: Money | null;
}

const required = (path: string): FieldIssue => ({
  path,
  code: 'required',
  message: 'Fill in this field.',
});

/** What is missing, by the path of the cart's field. */
function missing(
  { cart, lines, requiresShipping, shipping, shippingRate }: CartView,
  settings: CheckoutSettings,
  { termsAccepted }: Agreement,
): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (lines.length === 0) {
    issues.push({ path: 'lines', code: 'empty', message: 'The cart is empty.' });
  }
  if (cart.email === null) issues.push(required('email'));
  if (settings.phone === 'required' && cart.phone === '') issues.push(required('phone'));
  const addresses = [
    ['shippingAddress', requiresShipping ? cart.shippingAddress : null],
    ['billingAddress', cart.billingAddress],
  ] as const;
  for (const [path, address] of addresses) {
    if (address === null) continue;
    if (address.lastName === '') issues.push(required(`${path}.lastName`));
    if (settings.company === 'required' && address.company === '') {
      issues.push(required(`${path}.company`));
    }
  }
  if (requiresShipping && cart.shippingAddress === null) issues.push(required('shippingAddress'));
  if (shipping.kind === 'unavailable') {
    issues.push({
      path: 'shippingAddress',
      code: shipping.reason,
      message: 'The store does not ship this cart to this address.',
    });
  }
  if (shipping.kind === 'rates' && shippingRate === null) issues.push(required('shippingRate'));
  if (settings.termsRequired && !termsAccepted) {
    issues.push({
      path: 'termsAccepted',
      code: 'required',
      message: 'Accept the terms to place the order.',
    });
  }
  return issues;
}

/**
 * The draft of the order, or why there can be none yet: `validation_failed` with what is missing,
 * `insufficient_stock` for a line that cannot be bought, `conflict` when the total is no longer
 * what the shopper was shown.
 */
export function draftOf(
  view: CartView,
  settings: CheckoutSettings,
  agreement: Agreement,
  details: { readonly locale: string; readonly method: PaymentMethod | null },
): Result<OrderDraft, AppError> {
  const issues = missing(view, settings, agreement);
  if (issues.length > 0) return err(validationError(issues));
  const { cart, totals } = view;
  // `missing` has asked for it.
  if (cart.email === null) throw new Error('A cart without an email passed the checks');
  const lines: OrderDraft['lines'][number][] = [];
  for (const { line, variant, availability } of view.lines) {
    if (variant === undefined || !availability.available) {
      return err(
        appError('insufficient_stock', 'Something in the cart can no longer be bought.', {
          meta: { available: availability.quantityAvailable ?? 0 },
        }),
      );
    }
    lines.push({
      id: line.id,
      variantId: line.variantId,
      productId: variant.productId,
      isCustom: line.custom !== null,
      title: variant.productTitle,
      // A product without options has one variant, whose name means nothing to a shopper.
      variantTitle: variant.optionValues.length === 0 ? '' : variant.title,
      sku: variant.sku,
      imageId: variant.imageId,
      quantity: line.quantity,
      properties: line.properties,
      taxable: variant.taxable,
      requiresShipping: variant.requiresShipping,
      weightGrams: variant.weightGrams,
    });
  }
  const { expectedTotal } = agreement;
  if (expectedTotal !== null && !moneyEquals(expectedTotal, totals.total)) {
    return err(
      appError('conflict', 'The total has changed. Check the order again.', {
        meta: { reason: 'total_changed' },
      }),
    );
  }
  const { method } = details;
  return ok({
    cartId: cart.id,
    email: cart.email,
    phone: settings.phone === 'hidden' ? '' : cart.phone,
    locale: details.locale,
    note: cart.note ?? '',
    attributes: cart.attributes,
    attribution: cart.attribution,
    shippingAddress: view.requiresShipping ? cart.shippingAddress : null,
    billingAddress: cart.billingAddress,
    lines,
    totals,
    taxedAt: view.taxes.place,
    ...(view.shippingRate === null
      ? {}
      : {
          delivery: {
            method: view.shippingRate.method,
            instructions: view.shippingRate.instructions,
          },
        }),
    payment:
      method === null
        ? null
        : {
            provider: method.provider,
            name: method.displayName,
            instructions: method.instructions,
          },
    test: method?.mode === 'test',
  });
}

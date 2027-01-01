// The values of the form of a draft order, in the store's conventions, and what the API is sent for
// them (ORD-008). The API computes what it comes to; nothing here computes with money.
import { DraftOrderInput } from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';
import type { z } from 'zod';

import type { DraftOrder } from '../../api.ts';

export type DraftBody = z.output<typeof DraftOrderInput>;
export type DraftAddress = NonNullable<DraftOrder['shippingAddress']>;

interface DraftLineValues {
  /** `null` for an item of the merchant's own. */
  readonly variantId: string | null;
  readonly title: string;
  /** The variant and its SKU, as they are shown; empty for an item of one's own. */
  readonly detail: string;
  readonly quantity: string;
  /** Empty for the catalog's price. */
  readonly price: string;
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
}

export interface DraftValues {
  readonly customerId: string | null;
  readonly email: string;
  readonly phone: string;
  readonly note: string;
  readonly lines: DraftLineValues[];
  /** `rates`: the customer chooses among the store's own. */
  readonly shipping: 'rates' | 'agreed';
  readonly shippingName: string;
  readonly shippingPrice: string;
  readonly shippingAddress: DraftAddress | null;
  readonly billingAddress: DraftAddress | null;
}

export interface MoneyConventions {
  readonly currency: CurrencyCode;
  readonly locale: string;
}

export function draftValues(
  draft: DraftOrder | null,
  { currency, locale }: MoneyConventions,
): DraftValues {
  return {
    customerId: draft?.customerId ?? null,
    email: draft?.email ?? '',
    phone: draft?.phone ?? '',
    note: draft?.note ?? '',
    lines: (draft?.lines ?? []).map((line) => ({
      variantId: line.variantId,
      title: line.title,
      detail: detailOf(line),
      quantity: String(line.quantity),
      price: line.hasOwnPrice ? groupedAmountInputOf(line.price.amount, currency, locale) : '',
      taxable: line.taxable,
      requiresShipping: line.requiresShipping,
    })),
    shipping: (draft?.shipping ?? null) === null ? 'rates' : 'agreed',
    shippingName: draft?.shipping?.name ?? '',
    shippingPrice:
      (draft?.shipping ?? null) === null
        ? ''
        : groupedAmountInputOf(draft?.shipping?.price.amount ?? 0, currency, locale),
    shippingAddress: draft?.shippingAddress ?? null,
    billingAddress: draft?.billingAddress ?? null,
  };
}

/** What tells a variant from another of its product. */
const detailOf = ({
  variantTitle,
  sku,
}: {
  readonly variantTitle: string;
  readonly sku: string | null;
}): string => [variantTitle, sku ?? ''].filter((part) => part !== '').join(' · ');

export interface DraftIssue {
  /** As the form names it, such as `lines.0.price`. */
  readonly path: string;
  readonly code: string;
}

/** `lines[0].price` of the API, or `['lines', 0, 'price']` of the contract, on the form's fields. */
export function draftFieldOf(path: string): string {
  const field = path.replace(/\[(\d+)\]/g, '.$1');
  if (field === 'shipping.name') return 'shippingName';
  if (field.startsWith('shipping.price')) return 'shippingPrice';
  // What cannot be sold is said where its number is.
  if (field.endsWith('.variantId')) return field.replace(/variantId$/u, 'quantity');
  return /^lines\.\d+\.price\./u.test(field) ? field.replace(/\.price\..*$/u, '.price') : field;
}

/** The request of the form, or what is wrong with its fields. */
export function draftBody(
  values: DraftValues,
  { currency, locale }: MoneyConventions,
):
  | { readonly ok: true; readonly body: DraftBody }
  | { readonly ok: false; readonly issues: readonly DraftIssue[] } {
  const issues: DraftIssue[] = [];
  const amountOf = (path: string, typed: string, isRequired: boolean) => {
    if (typed.trim() === '') {
      if (isRequired) issues.push({ path, code: 'required' });
      return null;
    }
    const amount = parseAmountInput(typed, currency, locale);
    if (amount === null) issues.push({ path, code: 'invalid_amount' });
    return amount === null ? null : { amount };
  };
  const lines = values.lines.map((line, index) => {
    const own = line.variantId === null;
    const price = amountOf(`lines.${String(index)}.price`, line.price, own);
    return {
      variantId: line.variantId,
      title: own ? line.title : null,
      // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- anchored, without nested repetition; parts that do not overlap
      quantity: /^\s*\d+\s*$/u.test(line.quantity) ? Number(line.quantity) : 0,
      // A price that is missing was named above; it is not the catalog's.
      price: price ?? (own ? { amount: 0 } : null),
      taxable: line.taxable,
      requiresShipping: line.requiresShipping,
    };
  });
  const agreed = values.shipping === 'agreed';
  const shippingPrice = agreed ? amountOf('shippingPrice', values.shippingPrice, true) : null;
  const parsed = DraftOrderInput.safeParse({
    customerId: values.customerId,
    email: values.email.trim(),
    phone: values.phone,
    note: values.note,
    lines,
    shipping: agreed ? { name: values.shippingName, price: shippingPrice ?? { amount: 0 } } : null,
    shippingAddress: values.shippingAddress,
    billingAddress: values.billingAddress,
  });
  for (const { path, code } of parsed.error?.issues ?? []) {
    const field = draftFieldOf(path.map(String).join('.'));
    issues.push({ path: field, code: field.endsWith('.quantity') ? 'invalid_units' : code });
  }
  return parsed.success && issues.length === 0
    ? { ok: true, body: parsed.data }
    : { ok: false, issues };
}

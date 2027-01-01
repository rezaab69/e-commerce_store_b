// What was typed into the table of products (P8.7.5), and what of it is sent: the products that
// changed, each with the fields that did. Its variants are named, all of them, since the API takes
// those left out as removed.
import type { CurrencyCode } from '@sb/core';
import { groupedAmountInputOf, parseAmountInput } from '@sb/i18n';

import type { AdminApi, Product } from '../api.ts';

export const PRODUCT_FIELDS = ['title', 'status', 'vendor', 'productType'] as const;
export const VARIANT_FIELDS = ['sku', 'price', 'compareAtPrice'] as const;
type ProductField = (typeof PRODUCT_FIELDS)[number];
type VariantField = (typeof VARIANT_FIELDS)[number];

/** The texts that were typed, by `cellOf`; a cell nobody touched is not in it. */
export type Typed = Readonly<Record<string, string>>;
export type CellError = 'required' | 'invalid_amount';

interface Conventions {
  readonly currency: CurrencyCode;
  readonly locale: string;
}

export const cellOf = (id: string, field: ProductField | VariantField): string => `${id}.${field}`;

export function productText(product: Product, field: ProductField): string {
  return product[field] ?? '';
}

export function variantText(
  variant: Product['variants'][number],
  field: VariantField,
  { currency, locale }: Conventions,
): string {
  if (field === 'sku') return variant.sku ?? '';
  const amount = variant[field]?.amount;
  return amount === undefined ? '' : groupedAmountInputOf(amount, currency, locale);
}

type Body = Parameters<AdminApi['updateProduct']>[0]['body'];

export type ProductUpdate =
  | { readonly kind: 'unchanged' }
  | { readonly kind: 'wrong'; readonly errors: Readonly<Record<string, CellError>> }
  | { readonly kind: 'changed'; readonly body: Body };

export function updateOf(product: Product, typed: Typed, conventions: Conventions): ProductUpdate {
  const errors: Record<string, CellError> = {};
  /** What a cell says now, or `undefined` when that is what it said before. */
  const change = (cell: string, before: string): string | undefined => {
    const now = typed[cell]?.trim();
    return now === before ? undefined : now;
  };
  const body: Record<string, unknown> = {};
  for (const field of PRODUCT_FIELDS) {
    const now = change(cellOf(product.id, field), productText(product, field));
    if (now === undefined) continue;
    if (field === 'title' && now === '') errors[cellOf(product.id, field)] = 'required';
    body[field] = now === '' ? null : now;
  }
  const variants = product.variants.map((variant) => {
    const changed: Record<string, unknown> = { id: variant.id };
    for (const field of VARIANT_FIELDS) {
      const cell = cellOf(variant.id, field);
      const now = change(cell, variantText(variant, field, conventions));
      if (now === undefined) continue;
      if (field === 'sku' || (field === 'compareAtPrice' && now === '')) {
        changed[field] = now === '' ? null : now;
        continue;
      }
      const amount = parseAmountInput(now, conventions.currency, conventions.locale);
      if (amount === null) errors[cell] = 'invalid_amount';
      else changed[field] = { amount };
    }
    return changed;
  });
  if (Object.keys(errors).length > 0) return { kind: 'wrong', errors };
  // More than its identifier.
  if (variants.some((variant) => Object.keys(variant).length > 1)) body.variants = variants;
  // Verified boundary: written above, field by field, as the contract has them.
  return Object.keys(body).length === 0 ? { kind: 'unchanged' } : { kind: 'changed', body };
}

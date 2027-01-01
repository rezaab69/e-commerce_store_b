// The product editor's values (P2.6.2): text as merchants type it, in the store's currency and
// weight unit and the admin's language, and the request the API takes. Amounts and weights are read
// by `@sb/i18n`, digit by digit; nothing here computes with money.
import type { CreateProductRequest, WEIGHT_UNITS } from '@sb/contracts';
import type { CurrencyCode } from '@sb/core';
import {
  groupedAmountInputOf,
  dateTimeInputOf,
  decimalInputOf,
  parseAmountInput,
  parseDateTimeInput,
  parseDecimalInput,
} from '@sb/i18n';

import type { z } from 'zod';

import type { Product } from '../api.ts';
import { suffixOf, type TemplateChoice, templateChoiceOf } from '../themes/template-field.tsx';

export type WeightUnit = (typeof WEIGHT_UNITS)[number];

/** What prices and weights are written in. */
export interface Units {
  readonly locale: string;
  readonly currency: CurrencyCode;
  readonly weightUnit: WeightUnit;
}

/** What the store's values are written in. */
export interface Conventions extends Units {
  /** Of the store: when a product is published is said in it. */
  readonly timeZone: string;
}

export interface OptionValues {
  readonly name: string;
  /** The values as typed, separated by commas. */
  readonly values: string;
}

export interface VariantValues {
  /** The variant's identifier once saved. */
  readonly id: string | null;
  readonly optionValues: readonly string[];
  readonly price: string;
  readonly compareAtPrice: string;
  readonly cost: string;
  readonly sku: string;
  readonly barcode: string;
  readonly taxable: boolean;
  readonly requiresShipping: boolean;
  readonly weight: string;
  /** The weight as stored: kept as it is while `weight` still shows it. */
  readonly weightGrams: number | null;
  readonly tracked: boolean;
  /** Keeps selling at zero stock (`inventoryPolicy: continue`). */
  readonly continueSelling: boolean;
  /** On hand at the default location, as typed. */
  readonly onHand: string;
  /** On hand when the editor opened; `null` for a new variant or unknown stock. */
  readonly onHandBefore: number | null;
  /** At how many staff are told, as typed (INV-005). */
  readonly lowStockThreshold: string;
}

export interface ProductValues {
  readonly title: string;
  readonly descriptionHtml: string;
  readonly status: Product['status'];
  /** When a draft is published by itself, as a `datetime-local` field holds it; may be empty. */
  readonly publishAt: string;
  /** The time as stored: kept as it is while `publishAt` still shows it. */
  readonly publishAtBefore: string | null;
  readonly handle: string;
  readonly vendor: string;
  readonly productType: string;
  /** Tags as typed, separated by commas. */
  readonly tags: string;
  readonly template: TemplateChoice;
  readonly seoTitle: string;
  readonly seoDescription: string;
  /** Images of the media library, in order; the first is featured. */
  readonly media: readonly string[];
  readonly options: readonly OptionValues[];
  readonly variants: readonly VariantValues[];
}

/** Grams in one unit; a pound and an ounce exactly as defined. */
const GRAMS_PER: Readonly<Record<WeightUnit, number>> = {
  g: 1,
  kg: 1000,
  lb: 453.592_37,
  oz: 28.349_523_125,
};

/** Values split on commas, trimmed, each kept once, case aside, in their first spelling. */
export function splitValues(text: string): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const part of text.split(',')) {
    const value = part.trim();
    const key = value.toLocaleLowerCase();
    if (value === '' || seen.has(key)) continue;
    seen.add(key);
    values.push(value);
  }
  return values;
}

/** The options that make variants: those with a name and values. */
function usableOptions(options: readonly OptionValues[]): { name: string; values: string[] }[] {
  return options
    .map((option) => ({ name: option.name.trim(), values: splitValues(option.values) }))
    .filter(({ name, values }) => name !== '' && values.length > 0);
}

function keyOf(optionValues: readonly string[]): string {
  return optionValues.map((value) => value.toLocaleLowerCase()).join('\u0000');
}

/**
 * The variants of `options`: one per combination of values, in the options' order (CAT-002). A
 * variant whose values still fit keeps what was entered for it; a new one starts from the first
 * variant's settings, without its identity, SKU, barcode or stock.
 */
export function matchVariants(
  options: readonly OptionValues[],
  current: readonly VariantValues[],
): VariantValues[] {
  const template = current[0] ?? emptyVariant();
  const usable = usableOptions(options);
  if (usable.length === 0) return [{ ...template, optionValues: [] }];
  const combinations = usable.reduce<string[][]>(
    (partial, option) =>
      partial.flatMap((prefix) => option.values.map((value) => [...prefix, value])),
    [[]],
  );
  const existing = new Map(current.map((variant) => [keyOf(variant.optionValues), variant]));
  return combinations.map((optionValues) => {
    const kept = existing.get(keyOf(optionValues));
    return kept === undefined
      ? {
          ...template,
          id: null,
          optionValues,
          sku: '',
          barcode: '',
          onHand: '',
          onHandBefore: null,
        }
      : { ...kept, optionValues };
  });
}

function emptyVariant(): VariantValues {
  return {
    id: null,
    optionValues: [],
    price: '',
    compareAtPrice: '',
    cost: '',
    sku: '',
    barcode: '',
    taxable: true,
    requiresShipping: true,
    weight: '',
    weightGrams: null,
    tracked: true,
    continueSelling: false,
    onHand: '',
    onHandBefore: null,
    lowStockThreshold: '',
  };
}

/** A new product: a draft with its one default variant. */
export function emptyProductValues(): ProductValues {
  return {
    title: '',
    descriptionHtml: '',
    status: 'draft',
    publishAt: '',
    publishAtBefore: null,
    handle: '',
    vendor: '',
    productType: '',
    tags: '',
    template: 'usual',
    seoTitle: '',
    seoDescription: '',
    media: [],
    options: [],
    variants: [emptyVariant()],
  };
}

/** Whole grams of a weight typed in `unit`; `null` when empty, `undefined` when unreadable. */
export function gramsOf(text: string, unit: WeightUnit, locale: string): number | null | undefined {
  if (text.trim() === '') return null;
  const decimal = parseDecimalInput(text, locale, 3);
  return decimal === null ? undefined : Math.round(Number(decimal) * GRAMS_PER[unit]);
}

/** Grams shown in `unit`, to at most two decimals for pounds and ounces. */
export function weightTextOf(grams: number | null, unit: WeightUnit, locale: string): string {
  if (grams === null) return '';
  const value = grams / GRAMS_PER[unit];
  // Verified boundary: a finite non-negative number written without an exponent.
  return decimalInputOf(
    value.toFixed(5) as `${number}`,
    locale,
    unit === 'kg' || unit === 'g' ? 3 : 2,
  );
}

/** A product's values, in the store's conventions; `onHand` by variant, when known. */
export function valuesOfProduct(
  product: Product,
  onHand: ReadonlyMap<string, number> | null,
  { locale, currency, weightUnit, timeZone }: Conventions,
): ProductValues {
  const amount = (price: { readonly amount: number } | null) =>
    price === null ? '' : groupedAmountInputOf(price.amount, currency, locale);
  return {
    title: product.title,
    descriptionHtml: product.descriptionHtml,
    status: product.status,
    publishAt:
      product.publishAt === null ? '' : dateTimeInputOf(new Date(product.publishAt), timeZone),
    publishAtBefore: product.publishAt,
    handle: product.handle,
    vendor: product.vendor ?? '',
    productType: product.productType ?? '',
    tags: product.tags.join(', '),
    template: templateChoiceOf(product.templateSuffix),
    seoTitle: product.seo.title ?? '',
    seoDescription: product.seo.description ?? '',
    media: product.media.map(({ id }) => id),
    options: product.options.map((option) => ({
      name: option.name,
      values: option.values.join(', '),
    })),
    variants: product.variants.map((variant) => {
      const stock = onHand?.get(variant.id) ?? null;
      return {
        id: variant.id,
        optionValues: variant.optionValues,
        price: amount(variant.price),
        compareAtPrice: amount(variant.compareAtPrice),
        cost: amount(variant.cost),
        sku: variant.sku ?? '',
        barcode: variant.barcode ?? '',
        taxable: variant.taxable,
        requiresShipping: variant.requiresShipping,
        weight: weightTextOf(variant.weightGrams, weightUnit, locale),
        weightGrams: variant.weightGrams,
        tracked: variant.inventoryTracked,
        continueSelling: variant.inventoryPolicy === 'continue',
        onHand: stock === null ? '' : String(stock),
        onHandBefore: stock,
        lowStockThreshold:
          variant.lowStockThreshold === null ? '' : String(variant.lowStockThreshold),
      };
    }),
  };
}

type IssueCode =
  | 'required'
  | 'duplicate'
  | 'invalid_amount'
  | 'invalid_weight'
  | 'invalid_quantity'
  | 'invalid_date';

export interface FormIssue {
  readonly path: string;
  readonly code: IssueCode;
}

type ProductRequest = z.input<typeof CreateProductRequest>;

type VariantBody = NonNullable<ProductRequest['variants']>[number];

/** What the editor sends: every field, so that a save replaces the product as shown. */
export type ProductBody = ProductRequest &
  Required<Pick<ProductRequest, 'options' | 'variants' | 'media' | 'tags'>>;

const QUANTITY = /^\d{1,10}$/u;

/** When a draft is published; `null` for never by itself, `undefined` for no date and time. */
function publishTimeOf(
  { status, publishAt, publishAtBefore }: ProductValues,
  timeZone: string,
): string | null | undefined {
  if (status !== 'draft' || publishAt === '') return null;
  const isUnchanged =
    publishAtBefore !== null && dateTimeInputOf(new Date(publishAtBefore), timeZone) === publishAt;
  return isUnchanged ? publishAtBefore : parseDateTimeInput(publishAt, timeZone)?.toISOString();
}

function orNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The request for the values, or the issues by field: amounts the currency cannot have, weights
 * and quantities that are not numbers, options without values or with a name used twice.
 */
export function requestOf(
  values: ProductValues,
  { locale, currency, weightUnit, timeZone }: Conventions,
):
  | { readonly ok: true; readonly body: ProductBody }
  | { readonly ok: false; readonly issues: FormIssue[] } {
  const issues: FormIssue[] = [];
  if (values.title.trim() === '') issues.push({ path: 'title', code: 'required' });
  const names = new Set<string>();
  values.options.forEach((option, index) => {
    const name = option.name.trim().toLocaleLowerCase();
    if (name === '') return;
    if (names.has(name)) issues.push({ path: `options.${String(index)}.name`, code: 'duplicate' });
    names.add(name);
    if (splitValues(option.values).length === 0) {
      issues.push({ path: `options.${String(index)}.values`, code: 'required' });
    }
  });
  const variants = values.variants.map((variant, index): VariantBody => {
    const at = (field: string) => `variants.${String(index)}.${field}`;
    const amount = (field: 'price' | 'compareAtPrice' | 'cost', required: boolean) => {
      const text = variant[field];
      if (text.trim() === '') {
        if (required) issues.push({ path: at(field), code: 'required' });
        return null;
      }
      const parsed = parseAmountInput(text, currency, locale);
      if (parsed === null) issues.push({ path: at(field), code: 'invalid_amount' });
      return parsed === null ? null : { amount: parsed };
    };
    const price = amount('price', true);
    const compareAtPrice = amount('compareAtPrice', false);
    const cost = amount('cost', false);
    const unchanged = variant.weight === weightTextOf(variant.weightGrams, weightUnit, locale);
    const grams = unchanged ? variant.weightGrams : gramsOf(variant.weight, weightUnit, locale);
    if (grams === undefined) issues.push({ path: at('weight'), code: 'invalid_weight' });
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- QUANTITY is anchored, without nested repetition, at most 10 digits
    if (variant.onHand.trim() !== '' && !QUANTITY.test(variant.onHand.trim())) {
      issues.push({ path: at('onHand'), code: 'invalid_quantity' });
    }
    const threshold = variant.lowStockThreshold.trim();
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- QUANTITY is anchored, without nested repetition, at most 10 digits
    if (threshold !== '' && !QUANTITY.test(threshold)) {
      issues.push({ path: at('lowStockThreshold'), code: 'invalid_quantity' });
    }
    return {
      ...(variant.id === null ? {} : { id: variant.id }),
      optionValues: [...variant.optionValues],
      price: price ?? { amount: 0 },
      compareAtPrice,
      cost,
      sku: orNull(variant.sku),
      barcode: orNull(variant.barcode),
      taxable: variant.taxable,
      requiresShipping: variant.requiresShipping,
      weightGrams: grams ?? null,
      inventoryTracked: variant.tracked,
      inventoryPolicy: variant.continueSelling ? 'continue' : 'deny',
      lowStockThreshold: threshold === '' ? null : Number(threshold),
    };
  });
  const publishAt = publishTimeOf(values, timeZone);
  if (publishAt === undefined) issues.push({ path: 'publishAt', code: 'invalid_date' });
  if (issues.length > 0) return { ok: false, issues };
  const handle = values.handle.trim();
  return {
    ok: true,
    body: {
      title: values.title.trim(),
      ...(handle === '' ? {} : { handle }),
      descriptionHtml: values.descriptionHtml,
      publishAt: publishAt ?? null,
      status: values.status,
      vendor: orNull(values.vendor),
      productType: orNull(values.productType),
      tags: splitValues(values.tags),
      seo: { title: orNull(values.seoTitle), description: orNull(values.seoDescription) },
      templateSuffix: suffixOf(values.template),
      options: usableOptions(values.options),
      variants,
      media: [...values.media],
    },
  };
}

/**
 * The stock to count after saving: tracked variants whose quantity was changed (a new variant
 * starts at zero), by the identifiers the saved product gave them.
 */
export function stockChangesOf(
  values: ProductValues,
  saved: Product,
): { readonly variantId: string; readonly onHand: number }[] {
  const savedIds = new Map(
    saved.variants.map((variant) => [keyOf(variant.optionValues), variant.id]),
  );
  return values.variants.flatMap((variant) => {
    const text = variant.onHand.trim();
    if (!variant.tracked || text === '' || !QUANTITY.test(text)) return [];
    const onHand = Number(text);
    if (onHand === (variant.onHandBefore ?? 0)) return [];
    const variantId = variant.id ?? savedIds.get(keyOf(variant.optionValues));
    return variantId === undefined ? [] : [{ variantId, onHand }];
  });
}

/** Fields of the variants that the form has under the same name. */
const VARIANT_FIELDS: Readonly<Record<string, string>> = {
  price: 'price',
  compareAtPrice: 'compareAtPrice',
  cost: 'cost',
  sku: 'sku',
  barcode: 'barcode',
  weightGrams: 'weight',
  lowStockThreshold: 'lowStockThreshold',
};

const SAME_FIELDS = new Set([
  'title',
  'handle',
  'descriptionHtml',
  'vendor',
  'productType',
  'status',
  'publishAt',
]);

/**
 * The form field of an issue the API reported (`variants[2].price.amount` → `variants.2.price`),
 * or `null` when no single field holds it, as for the number of variants.
 */
export function formPathOf(apiPath: string): string | null {
  if (SAME_FIELDS.has(apiPath)) return apiPath;
  if (/^tags(?:\[\d+\])?$/u.test(apiPath)) return 'tags';
  if (apiPath === 'seo.title') return 'seoTitle';
  if (apiPath === 'seo.description') return 'seoDescription';
  const option = /^options\[(?<index>\d+)\]\.(?<field>name|values)/u.exec(apiPath);
  if (option?.groups !== undefined) {
    return `options.${option.groups.index ?? ''}.${option.groups.field ?? ''}`;
  }
  const variant = /^variants\[(?<index>\d+)\]\.(?<field>\w+)/u.exec(apiPath);
  const field =
    variant?.groups === undefined ? undefined : VARIANT_FIELDS[variant.groups.field ?? ''];
  return field === undefined ? null : `variants.${variant?.groups?.index ?? ''}.${field}`;
}

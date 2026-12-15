// What a shopper chose on a collection or search page (SFR-004, SFR-005; P3.7.2, P3.7.3): the
// filters, the sort and the page, kept in the page's address so that it can be shared, bookmarked
// and followed back, and so that the page works without JavaScript: a plain form of these fields
// submits to the same address. Themes read it with `readListing` and write it with `listingUrl`;
// they never read or write the query themselves.
//
// The address holds what the shopper typed for prices, in the store's way of writing amounts
// (`minPrice=12,50` in German); everything else is as the Storefront API names it.
import { COLLECTION_PRODUCT_SORTS, optionFilterValue, parseOptionFilterValue } from '@sb/contracts';
import { amountInputOf, parseAmountInput } from '@sb/i18n';

import type { RouteContext } from '../definitions.ts';
import { renderContext } from '../primitives/context.ts';
import type { ProductListing, ProductSort } from './types.ts';

export type { ProductListing, ProductSort } from './types.ts';

export const PRODUCT_SORTS: readonly ProductSort[] = COLLECTION_PRODUCT_SORTS;

/**
 * The query parameters of a listing, in the order an address writes them: the names of a filter
 * form's fields, which submits them with GET (`option` with `optionFilterValue`, the prices with
 * `priceFieldValue`).
 */
export const LISTING_FIELDS = Object.freeze({
  q: 'q',
  sort: 'sort',
  available: 'available',
  vendors: 'vendor',
  productTypes: 'productType',
  tags: 'tag',
  options: 'option',
  minPrice: 'minPrice',
  maxPrice: 'maxPrice',
  cursor: 'cursor',
} as const);
const PARAMETERS = LISTING_FIELDS;

/**
 * Every query parameter a listing reads: the storefront marks a page that has one as a view of
 * the listing, not a page of its own, for search engines (P3.7.4).
 */
export const LISTING_PARAMETERS: readonly string[] = Object.values(PARAMETERS);

function valuesOf(route: RouteContext, name: string): string[] {
  const values = (route.query[name] ?? []).map((value) => value.trim());
  return [...new Set(values.filter((value) => value !== ''))];
}

function firstOf(route: RouteContext, name: string): string | null {
  return valuesOf(route, name)[0] ?? null;
}

function isSort(value: string | null): value is ProductSort {
  return (PRODUCT_SORTS as readonly (string | null)[]).includes(value);
}

/** The values of each option, its first spelling kept: names compare case aside, as in the API. */
function optionsOf(texts: readonly string[]): ProductListing['options'] {
  const options = new Map<string, { name: string; values: string[] }>();
  for (const text of texts) {
    const pair = parseOptionFilterValue(text);
    if (pair === null) continue;
    const key = pair.name.toLowerCase();
    const option = options.get(key) ?? { name: pair.name, values: [] };
    if (!option.values.includes(pair.value)) option.values.push(pair.value);
    options.set(key, option);
  }
  return [...options.values()];
}

/** The listing the page's address asks for; what it cannot read is left out. */
export function readListing(route: RouteContext): ProductListing {
  const { currency, locale } = renderContext();
  const amount = (name: string): number | null => {
    const text = firstOf(route, name);
    return text === null ? null : parseAmountInput(text, currency, locale);
  };
  const sort = firstOf(route, PARAMETERS.sort);
  const available = firstOf(route, PARAMETERS.available);
  return {
    sort: isSort(sort) ? sort : null,
    available: available === 'true' ? true : available === 'false' ? false : null,
    vendors: valuesOf(route, PARAMETERS.vendors),
    productTypes: valuesOf(route, PARAMETERS.productTypes),
    tags: valuesOf(route, PARAMETERS.tags),
    options: optionsOf(valuesOf(route, PARAMETERS.options)),
    price: { min: amount(PARAMETERS.minPrice), max: amount(PARAMETERS.maxPrice) },
    cursor: firstOf(route, PARAMETERS.cursor),
  };
}

/** Whether the listing narrows the products; the sort and the page do not. */
export function hasFilters(listing: ProductListing): boolean {
  return (
    listing.available !== null ||
    listing.vendors.length > 0 ||
    listing.productTypes.length > 0 ||
    listing.tags.length > 0 ||
    listing.options.some(({ values }) => values.length > 0) ||
    listing.price.min !== null ||
    listing.price.max !== null
  );
}

/** The listing without its filters, on its first page, in the same order. */
export function withoutFilters(listing: ProductListing): ProductListing {
  return {
    sort: listing.sort,
    available: null,
    vendors: [],
    productTypes: [],
    tags: [],
    options: [],
    price: { min: null, max: null },
    cursor: null,
  };
}

/**
 * The address of `listing` on the route's page: its path, the words of a search, then the
 * listing. Links to another page of results change `cursor`; links that change a filter set it
 * to `null`, since a cursor belongs to its filters.
 */
export function listingUrl(route: RouteContext, listing: ProductListing): string {
  const { currency, locale } = renderContext();
  const query = new URLSearchParams();
  const words = firstOf(route, PARAMETERS.q);
  if (words !== null) query.append(PARAMETERS.q, words);
  if (listing.sort !== null) query.append(PARAMETERS.sort, listing.sort);
  if (listing.available !== null) query.append(PARAMETERS.available, String(listing.available));
  for (const vendor of listing.vendors) query.append(PARAMETERS.vendors, vendor);
  for (const type of listing.productTypes) query.append(PARAMETERS.productTypes, type);
  for (const tag of listing.tags) query.append(PARAMETERS.tags, tag);
  for (const { name, values } of listing.options) {
    for (const value of values) query.append(PARAMETERS.options, optionFilterValue(name, value));
  }
  const { min, max } = listing.price;
  if (min !== null) query.append(PARAMETERS.minPrice, amountInputOf(min, currency, locale));
  if (max !== null) query.append(PARAMETERS.maxPrice, amountInputOf(max, currency, locale));
  if (listing.cursor !== null) query.append(PARAMETERS.cursor, listing.cursor);
  const text = query.toString();
  return text === '' ? route.path : `${route.path}?${text}`;
}

/** The value of an `option` field: the option's name and one of its values. */
export function optionFieldValue(name: string, value: string): string {
  return optionFilterValue(name, value);
}

/** An amount in minor units as a price field shows it, in the store's way; empty for none. */
export function priceFieldValue(amount: number | null): string {
  const { currency, locale } = renderContext();
  return amount === null ? '' : amountInputOf(amount, currency, locale);
}

/** The Storefront API's query of a listing: its filters, sort and cursor. */
export interface ListingApiQuery {
  readonly sort?: ProductSort;
  readonly available?: 'true' | 'false';
  readonly vendor?: string[];
  readonly productType?: string[];
  readonly tag?: string[];
  readonly option?: string[];
  readonly 'price[gte]'?: number;
  readonly 'price[lte]'?: number;
  readonly cursor?: string;
}

/** For the runtime's data client: the listing as the Storefront API's parameters. */
export function apiQueryOf(listing: ProductListing): ListingApiQuery {
  const options = listing.options.flatMap(({ name, values }) =>
    values.map((value) => optionFilterValue(name, value)),
  );
  return {
    ...(listing.sort === null ? {} : { sort: listing.sort }),
    ...(listing.available === null ? {} : { available: listing.available ? 'true' : 'false' }),
    ...(listing.vendors.length === 0 ? {} : { vendor: [...listing.vendors] }),
    ...(listing.productTypes.length === 0 ? {} : { productType: [...listing.productTypes] }),
    ...(listing.tags.length === 0 ? {} : { tag: [...listing.tags] }),
    ...(options.length === 0 ? {} : { option: options }),
    ...(listing.price.min === null ? {} : { 'price[gte]': listing.price.min }),
    ...(listing.price.max === null ? {} : { 'price[lte]': listing.price.max }),
    ...(listing.cursor === null ? {} : { cursor: listing.cursor }),
  };
}

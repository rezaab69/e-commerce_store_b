// What a shopper chose on a collection or search page (P3.7.2, P3.7.3), read from the page's
// address and written back into it: every filter, the sort and the page, with prices typed in the
// store's way.
import { createFormatters } from '@sb/i18n';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { RouteContext } from '../definitions.ts';
import { configureRenderContext, type RenderContext, storeMoney } from '../primitives/context.ts';
import { formatMoney } from '../primitives/money.tsx';
import {
  apiQueryOf,
  hasFilters,
  LISTING_FIELDS,
  LISTING_PARAMETERS,
  listingUrl,
  optionFieldValue,
  priceFieldValue,
  type ProductListing,
  readListing,
  withoutFilters,
} from './listing.ts';

function context(locale: string, currency: 'USD' | 'EUR' | 'JPY'): RenderContext {
  return {
    locale,
    direction: 'ltr',
    formatters: createFormatters({ locale, timeZone: 'UTC' }),
    currency,
    mode: 'live',
    previewToken: null,
    labels: { regularPrice: '', salePrice: '', priceFrom: (price) => price },
    text: (key) => key,
    store: { name: 'Lamp Works', customerAccounts: false, policies: [] },
    settings: {},
  };
}

function route(
  query: Record<string, string | string[]>,
  path = '/collections/lamps',
): RouteContext {
  const all = Object.fromEntries(
    Object.entries(query).map(([name, value]) => [name, [value].flat()]),
  );
  return {
    templateKey: 'collection',
    path,
    resource: null,
    searchParams: Object.fromEntries(
      Object.entries(all).map(([name, values]) => [name, values[0] ?? '']),
    ),
    query: all,
  };
}

let current = context('en', 'USD');
beforeEach(() => {
  current = context('en', 'USD');
  configureRenderContext(() => current);
});
afterEach(() => {
  configureRenderContext(null);
});

const NOTHING: ProductListing = {
  sort: null,
  available: null,
  vendors: [],
  productTypes: [],
  tags: [],
  options: [],
  price: { min: null, max: null },
  cursor: null,
};

describe('a listing read from the address', () => {
  it('is nothing chosen on a bare page', () => {
    expect(readListing(route({}))).toEqual(NOTHING);
    expect(hasFilters(NOTHING)).toBe(false);
  });

  it('holds every filter, each value once, the sort and the page', () => {
    const listing = readListing(
      route({
        sort: '-price',
        available: 'true',
        vendor: ['Acme', ' Acme ', 'Lumen'],
        productType: 'Lamp',
        tag: ['sale', ''],
        option: ['Color:Red', 'color:Blue', 'Size:L', 'nonsense'],
        minPrice: '10',
        maxPrice: '24.5',
        cursor: 'abc',
      }),
    );

    expect(listing).toEqual({
      sort: '-price',
      available: true,
      vendors: ['Acme', 'Lumen'],
      productTypes: ['Lamp'],
      tags: ['sale'],
      options: [
        { name: 'Color', values: ['Red', 'Blue'] },
        { name: 'Size', values: ['L'] },
      ],
      price: { min: 1_000, max: 2_450 },
      cursor: 'abc',
    });
    expect(hasFilters(listing)).toBe(true);
    expect(hasFilters({ ...NOTHING, sort: 'price', cursor: 'x' })).toBe(false);
  });

  it('reads prices as the store’s locale writes them, in the currency’s minor units', () => {
    current = context('de', 'EUR');
    expect(readListing(route({ minPrice: '1.234,5' })).price.min).toBe(123_450);
    current = context('en', 'JPY');
    expect(readListing(route({ maxPrice: '1500' })).price.max).toBe(1_500);
  });

  it.each([
    [{ sort: 'vendor' }],
    [{ available: 'maybe' }],
    [{ minPrice: '-5' }],
    [{ maxPrice: 'ten' }],
    [{ minPrice: '1.999' }],
  ])('leaves out what it cannot read: %o', (query) => {
    expect(readListing(route(query))).toEqual(NOTHING);
  });
});

describe('the address of a listing', () => {
  it('writes back what it read, the words of a search first', () => {
    const query = {
      q: 'desk lamp',
      sort: 'title',
      available: 'false',
      vendor: ['Acme', 'Lumen'],
      productType: 'Lamp',
      tag: 'sale',
      option: ['Color:Red', 'Fit\\: slim:Yes'],
      minPrice: '10.00',
      maxPrice: '20.50',
      cursor: 'abc',
    };
    const search = route(query, '/search');

    const url = listingUrl(search, readListing(search));

    expect(url).toBe(
      '/search?q=desk+lamp&sort=title&available=false&vendor=Acme&vendor=Lumen&productType=Lamp' +
        '&tag=sale&option=Color%3ARed&option=Fit%5C%3A+slim%3AYes&minPrice=10.00&maxPrice=20.50' +
        '&cursor=abc',
    );
    expect(
      readListing(route(Object.fromEntries(new URLSearchParams(url.split('?')[1])))),
    ).toMatchObject({ sort: 'title', price: { min: 1_000, max: 2_050 } });
  });

  it('is the bare path with nothing chosen, and keeps the sort without the filters', () => {
    const listing = readListing(route({ sort: 'price', vendor: 'Acme', cursor: 'x' }));

    expect(listingUrl(route({}), NOTHING)).toBe('/collections/lamps');
    expect(listingUrl(route({}), withoutFilters(listing))).toBe('/collections/lamps?sort=price');
  });
});

describe('the API query of a listing', () => {
  it('names each option value as the API takes it, and prices as bounds', () => {
    expect(
      apiQueryOf({
        ...NOTHING,
        sort: 'price',
        available: true,
        vendors: ['Acme'],
        options: [{ name: 'Fit: slim', values: ['Yes', 'No'] }],
        price: { min: 100, max: 500 },
        cursor: 'c',
      }),
    ).toEqual({
      sort: 'price',
      available: 'true',
      vendor: ['Acme'],
      option: ['Fit\\: slim:Yes', 'Fit\\: slim:No'],
      'price[gte]': 100,
      'price[lte]': 500,
      cursor: 'c',
    });
    expect(apiQueryOf(NOTHING)).toEqual({});
  });
});

describe('the fields of a filter form', () => {
  it('are named as the address names them, and read back as they were written', () => {
    current = context('de-DE', 'EUR');
    const submitted = route({
      [LISTING_FIELDS.vendors]: 'Acme',
      [LISTING_FIELDS.options]: optionFieldValue('Fit: slim', 'Yes'),
      [LISTING_FIELDS.minPrice]: priceFieldValue(1_250),
      [LISTING_FIELDS.maxPrice]: priceFieldValue(null),
    });

    expect(priceFieldValue(1_250)).toBe('12,50');
    expect(storeMoney(1_250)).toEqual({ amount: 1_250, currency: 'EUR' });
    expect(formatMoney(storeMoney(1_250))).toBe('12,50\u00a0€');
    expect(readListing(submitted)).toMatchObject({
      vendors: ['Acme'],
      options: [{ name: 'Fit: slim', values: ['Yes'] }],
      price: { min: 1_250, max: null },
    });
    expect(LISTING_PARAMETERS).toContain('cursor');
    expect(LISTING_PARAMETERS).toHaveLength(Object.keys(LISTING_FIELDS).length);
  });
});

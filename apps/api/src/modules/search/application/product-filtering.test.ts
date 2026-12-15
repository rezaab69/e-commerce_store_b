// Filtered collection views (P3.3.2) and search (P3.7.1): the engine is asked for active products
// only, of the collection when there is one, and each facet is counted under every filter but its
// own, an option's values under every filter but that option's.
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { FacetCounts, FacetRequest } from './ports.ts';
import { ProductFiltering } from './product-filtering.ts';

const storeId = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const collectionId = '0193c0a0-0000-7000-8000-0000000000c1' as Uuid;
const store = { storeId, collectionId };
const always = { status: 'active', collectionId };

function setup(answers: readonly FacetCounts[] = []) {
  const asked: { pages: unknown[]; facets: FacetRequest[]; searches: unknown[] } = {
    pages: [],
    facets: [],
    searches: [],
  };
  const filtering = new ProductFiltering(
    {
      documentIds: (index, ofStore, filter, page) => {
        asked.pages.push({ index, ofStore, filter, page });
        return Promise.resolve(['p1']);
      },
      facets: (_index, _store, requests) => {
        asked.facets.push(...requests);
        return Promise.resolve(answers);
      },
      searchIds: (index, ofStore, query) => {
        asked.searches.push({ index, ofStore, query });
        return Promise.resolve({ ids: ['p2', 'p1'], total: 7 });
      },
    },
    'sb_products',
  );
  return { filtering, asked };
}

const NO_COUNTS: FacetCounts = { counts: {}, ranges: {} };

describe('filtered collection views', () => {
  it('ask for the active products of the collection, sorted and paged', async () => {
    const { filtering, asked } = setup();

    const ids = await filtering.matching(
      store,
      { vendor: ['Acme'], priceMax: 500 },
      { order: { by: 'price', direction: 'desc' }, offset: 25, limit: 26 },
    );

    expect(ids).toEqual(['p1']);
    expect(asked.pages).toEqual([
      {
        index: 'sb_products',
        ofStore: storeId,
        filter: { ...always, vendor: ['Acme'], priceMax: 500 },
        page: { offset: 25, limit: 26, sort: ['price_min:desc'] },
      },
    ]);
  });

  it('count every facet at once when nothing is filtered', async () => {
    const { filtering, asked } = setup([
      {
        counts: {
          vendor: { Beta: 1, Acme: 3, Alpha: 1 },
          product_type: {},
          tags: { sale: 2 },
          available: { true: 3, false: 1 },
        },
        ranges: { price_min: { min: 100, max: 900 } },
      },
    ]);

    const facets = await filtering.facets(store, {});

    expect(asked.facets).toEqual([
      {
        filter: always,
        facets: ['vendor', 'product_type', 'tags', 'available', 'price_min', 'option_pairs'],
      },
    ]);
    expect(facets).toEqual({
      vendors: [
        { value: 'Acme', count: 3 },
        { value: 'Alpha', count: 1 },
        { value: 'Beta', count: 1 },
      ],
      productTypes: [],
      tags: [{ value: 'sale', count: 2 }],
      availability: { available: 3, unavailable: 1 },
      price: { min: 100, max: 900 },
      options: [],
    });
  });

  it('count a facet that is filtered by without its own filter', async () => {
    const { filtering, asked } = setup([
      { counts: { tags: { sale: 1 } }, ranges: {} },
      { counts: { vendor: { Acme: 1, Beta: 4 } }, ranges: {} },
      { counts: {}, ranges: { price_min: { min: 5, max: 50 } } },
    ]);

    const facets = await filtering.facets(store, { vendor: ['Acme'], priceMin: 10, priceMax: 20 });

    expect(asked.facets).toEqual([
      {
        filter: { ...always, vendor: ['Acme'], priceMin: 10, priceMax: 20 },
        facets: ['product_type', 'tags', 'available', 'option_pairs'],
      },
      { filter: { ...always, priceMin: 10, priceMax: 20 }, facets: ['vendor'] },
      { filter: { ...always, vendor: ['Acme'] }, facets: ['price_min'] },
    ]);
    expect(facets).toMatchObject({
      vendors: [
        { value: 'Beta', count: 4 },
        { value: 'Acme', count: 1 },
      ],
      availability: { available: 0, unavailable: 0 },
      price: { min: 5, max: 50 },
    });
  });

  it('have no price range when nothing matches', async () => {
    const { filtering } = setup([{ counts: {}, ranges: {} }]);

    expect((await filtering.facets(store, {})).price).toBeNull();
  });
});

describe('the options of products, as facets', () => {
  it('group values by option, case aside, the options whose values count most first', async () => {
    const { filtering } = setup([
      {
        counts: {
          option_pairs: {
            'Size:S': 2,
            'Color:Red': 4,
            'color:Blue': 1,
            'Size:M': 5,
            'Fit\\: slim:Yes': 1,
            'not a pair': 3,
          },
        },
        ranges: {},
      },
    ]);

    expect((await filtering.facets(store, {})).options).toEqual([
      {
        name: 'Size',
        values: [
          { value: 'M', count: 5 },
          { value: 'S', count: 2 },
        ],
      },
      {
        name: 'Color',
        values: [
          { value: 'Red', count: 4 },
          { value: 'Blue', count: 1 },
        ],
      },
      { name: 'Fit: slim', values: [{ value: 'Yes', count: 1 }] },
    ]);
  });

  it('count the values of an option filtered by under every filter but its own', async () => {
    const { filtering, asked } = setup([
      { counts: { option_pairs: { 'Color:Red': 1, 'Size:L': 1, 'Size:S': 1 } }, ranges: {} },
      { counts: { tags: { sale: 1, new: 2 } }, ranges: {} },
      { counts: { option_pairs: { 'Color:Red': 2, 'color:Blue': 3, 'Size:L': 9 } }, ranges: {} },
    ]);
    const filter = {
      tags: ['sale'],
      options: [
        { name: 'color', values: ['Red'] },
        { name: 'Size', values: [] },
      ],
    };

    const facets = await filtering.facets(store, filter);

    expect(asked.facets).toEqual([
      {
        filter: { ...always, ...filter },
        facets: ['vendor', 'product_type', 'available', 'price_min', 'option_pairs'],
      },
      { filter: { ...always, options: filter.options }, facets: ['tags'] },
      {
        filter: { ...always, tags: ['sale'], options: [{ name: 'Size', values: [] }] },
        facets: ['option_pairs'],
      },
    ]);
    expect(facets.tags).toEqual([
      { value: 'new', count: 2 },
      { value: 'sale', count: 1 },
    ]);
    // The colors come from their own request, the sizes from the first.

    expect(facets.options).toEqual([
      {
        name: 'color',
        values: [
          { value: 'Blue', count: 3 },
          { value: 'Red', count: 2 },
        ],
      },
      {
        name: 'Size',
        values: [
          { value: 'L', count: 1 },
          { value: 'S', count: 1 },
        ],
      },
    ]);
  });
});

describe('search', () => {
  it('asks for active products of the store that hold the words, by relevance or as sorted', async () => {
    const { filtering, asked } = setup();

    const found = await filtering.search(
      storeId,
      'lantern',
      { available: true },
      { order: null, offset: 0, limit: 25 },
    );
    await filtering.search(
      storeId,
      'lantern',
      {},
      { order: { by: 'title', direction: 'asc' }, offset: 25, limit: 26 },
    );

    expect(found).toEqual({ ids: ['p2', 'p1'], total: 7 });
    expect(asked.searches).toEqual([
      {
        index: 'sb_products',
        ofStore: storeId,
        query: {
          q: 'lantern',
          filter: { available: true, status: 'active' },
          offset: 0,
          limit: 25,
        },
      },
      {
        index: 'sb_products',
        ofStore: storeId,
        query: {
          q: 'lantern',
          filter: { status: 'active' },
          sort: ['title:asc'],
          offset: 25,
          limit: 26,
        },
      },
    ]);
  });

  it('counts the facets of the results, with the words', async () => {
    const { filtering, asked } = setup([NO_COUNTS]);

    await filtering.facets({ storeId }, { available: false }, 'lantern');

    expect(asked.facets).toEqual([
      {
        q: 'lantern',
        filter: { status: 'active', available: false },
        facets: ['vendor', 'product_type', 'tags', 'price_min', 'option_pairs'],
      },
      { q: 'lantern', filter: { status: 'active' }, facets: ['available'] },
    ]);
  });

  it('suggests the most relevant active products', async () => {
    const { filtering, asked } = setup();

    expect(await filtering.suggest(storeId, 'lan', 4)).toEqual(['p2', 'p1']);
    expect(asked.searches).toEqual([
      {
        index: 'sb_products',
        ofStore: storeId,
        query: { q: 'lan', filter: { status: 'active' }, offset: 0, limit: 4 },
      },
    ]);
  });
});

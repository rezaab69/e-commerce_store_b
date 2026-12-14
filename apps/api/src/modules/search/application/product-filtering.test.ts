// Filtered collection views (P3.3.2): the engine is asked for the collection's active products
// only, and each facet is counted under every filter but its own.
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { FacetCounts, FacetRequest } from './ports.ts';
import { ProductFiltering } from './product-filtering.ts';

const storeId = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const collectionId = '0193c0a0-0000-7000-8000-0000000000c1' as Uuid;
const store = { storeId, collectionId };
const always = { status: 'active', collectionId };

function setup(answers: readonly FacetCounts[] = []) {
  const asked: { pages: unknown[]; facets: FacetRequest[] } = { pages: [], facets: [] };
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
    },
    'sb_products',
  );
  return { filtering, asked };
}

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
      { filter: always, facets: ['vendor', 'product_type', 'tags', 'available', 'price_min'] },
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
        facets: ['product_type', 'tags', 'available'],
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

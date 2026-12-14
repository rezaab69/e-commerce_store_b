// Filtered views of a collection, for the Storefront API (P3-WP3; API design §10.3; system
// architecture §11): which products match, in order, and what the collection can be filtered by.
// Answers are identifiers and counts only: the caller reads the products from the catalog, which
// alone decides what shoppers see. Every call goes to the engine, so never inside a transaction.
import type { Uuid } from '@sb/core';

import type { ProductSearchFilter } from '../domain/search-filter.ts';
import type { FacetCounts, FacetRequest, SearchEngine } from './ports.ts';

/** What shoppers filter a collection by. */
export type CollectionFilter = Pick<
  ProductSearchFilter,
  'available' | 'vendor' | 'productType' | 'tags' | 'priceMin' | 'priceMax'
>;

export interface FilteredOrder {
  readonly by: 'title' | 'price' | 'createdAt';
  readonly direction: 'asc' | 'desc';
}

interface FacetValue {
  readonly value: string;
  readonly count: number;
}

export interface CollectionFacets {
  readonly vendors: readonly FacetValue[];
  readonly productTypes: readonly FacetValue[];
  readonly tags: readonly FacetValue[];
  readonly availability: { readonly available: number; readonly unavailable: number };
  /** Of the products' lowest prices; `null` when nothing matches. */
  readonly price: { readonly min: number; readonly max: number } | null;
}

const SORT_ATTRIBUTES = { title: 'title', price: 'price_min', createdAt: 'created_at' } as const;

/** Each facet: its attribute, and the filters that are its own. */
const FACETS = {
  vendors: { attribute: 'vendor', own: ['vendor'] },
  productTypes: { attribute: 'product_type', own: ['productType'] },
  tags: { attribute: 'tags', own: ['tags'] },
  availability: { attribute: 'available', own: ['available'] },
  price: { attribute: 'price_min', own: ['priceMin', 'priceMax'] },
} as const satisfies Record<
  keyof CollectionFacets,
  { attribute: string; own: readonly (keyof CollectionFilter)[] }
>;

type FacetName = keyof typeof FACETS;

const FACET_NAMES = Object.keys(FACETS) as FacetName[];

function without(
  filter: ProductSearchFilter,
  keys: readonly (keyof CollectionFilter)[],
): ProductSearchFilter {
  return Object.fromEntries(
    Object.entries(filter).filter(([key]) => !(keys as readonly string[]).includes(key)),
  );
}

/**
 * The requests that count every facet under all filters but its own: one for the facets that are
 * not filtered by, and one for each that is.
 */
function facetRequests(filter: ProductSearchFilter): {
  readonly requests: readonly FacetRequest[];
  /** The request that answers each facet. */
  readonly answeredBy: Readonly<Record<FacetName, number>>;
} {
  const used = (name: FacetName) =>
    (FACETS[name].own as readonly (keyof CollectionFilter)[]).some(
      (key) => filter[key] !== undefined,
    );
  const [filtered, unfiltered] = [
    FACET_NAMES.filter(used),
    FACET_NAMES.filter((name) => !used(name)),
  ];
  const groups = [unfiltered, ...filtered.map((name) => [name])].filter(
    (group) => group.length > 0,
  );
  const answeredBy = Object.fromEntries(
    groups.flatMap((group, index) => group.map((name) => [name, index])),
  ) as Record<FacetName, number>;
  return {
    requests: groups.map((group) => ({
      filter: without(
        filter,
        group.flatMap((name) => [...FACETS[name].own]),
      ),
      facets: group.map((name) => FACETS[name].attribute),
    })),
    answeredBy,
  };
}

function valuesOf(counts: Readonly<Record<string, number>> | undefined): FacetValue[] {
  return Object.entries(counts ?? {})
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
}

/** Exported by `index.ts`. Rejects when the engine does not answer. */
export class ProductFiltering {
  readonly #engine: Pick<SearchEngine, 'documentIds' | 'facets'>;
  readonly #index: string;

  constructor(engine: Pick<SearchEngine, 'documentIds' | 'facets'>, index: string) {
    this.#engine = engine;
    this.#index = index;
  }

  /** The active products of the collection that match, in the order asked for. */
  async matching(
    store: { readonly storeId: Uuid; readonly collectionId: Uuid },
    filter: CollectionFilter,
    page: {
      readonly order: FilteredOrder | null;
      readonly offset: number;
      readonly limit: number;
    },
  ): Promise<readonly Uuid[]> {
    const { order, offset, limit } = page;
    const ids = await this.#engine.documentIds(
      this.#index,
      store.storeId,
      { ...filter, status: 'active', collectionId: store.collectionId },
      {
        offset,
        limit,
        ...(order === null ? {} : { sort: [`${SORT_ATTRIBUTES[order.by]}:${order.direction}`] }),
      },
    );
    // Verified boundary: the index's primary key is the product's UUID.
    return ids as readonly Uuid[];
  }

  async facets(
    store: { readonly storeId: Uuid; readonly collectionId: Uuid },
    filter: CollectionFilter,
  ): Promise<CollectionFacets> {
    const { requests, answeredBy } = facetRequests({
      ...filter,
      status: 'active',
      collectionId: store.collectionId,
    });
    const answers = await this.#engine.facets(this.#index, store.storeId, requests);
    const of = (name: FacetName): FacetCounts | undefined => answers[answeredBy[name]];
    const counts = (name: FacetName) => of(name)?.counts[FACETS[name].attribute];
    const price = of('price')?.ranges[FACETS.price.attribute];
    return {
      vendors: valuesOf(counts('vendors')),
      productTypes: valuesOf(counts('productTypes')),
      tags: valuesOf(counts('tags')),
      availability: {
        available: counts('availability')?.true ?? 0,
        unavailable: counts('availability')?.false ?? 0,
      },
      price: price === undefined ? null : { min: price.min, max: price.max },
    };
  }
}

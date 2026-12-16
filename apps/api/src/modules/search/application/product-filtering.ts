// Filtered views of a collection (P3-WP3) and search (P3-WP7), for the Storefront API (API design
// §10.3; system architecture §11): which products match, in order, and what they can be filtered
// by. Answers are identifiers and counts only: the caller reads the products from the catalog,
// which alone decides what shoppers see. Every call goes to the engine, so never inside a
// transaction.
import { parseOptionFilterValue } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import type { ProductSearchFilter } from '../domain/search-filter.ts';
import type { FacetCounts, FacetRequest, SearchEngine } from './ports.ts';

/** What shoppers filter products by. */
export type ProductFilter = Pick<
  ProductSearchFilter,
  'available' | 'vendor' | 'productType' | 'tags' | 'options' | 'priceMin' | 'priceMax'
>;

export interface FilteredOrder {
  readonly by: 'title' | 'price' | 'createdAt';
  readonly direction: 'asc' | 'desc';
}

interface FacetValue {
  readonly value: string;
  readonly count: number;
}

export interface ProductFacets {
  readonly vendors: readonly FacetValue[];
  readonly productTypes: readonly FacetValue[];
  readonly tags: readonly FacetValue[];
  readonly availability: { readonly available: number; readonly unavailable: number };
  /** Of the products' lowest prices; `null` when nothing matches. */
  readonly price: { readonly min: number; readonly max: number } | null;
  /** Each option by name, case aside, those whose values count most first. */
  readonly options: readonly {
    readonly name: string;
    readonly values: readonly FacetValue[];
  }[];
}

/** Where products are looked for: the store's catalog, or one collection of it. */
export interface ProductScope {
  readonly storeId: Uuid;
  readonly collectionId?: Uuid;
}

const SORT_ATTRIBUTES = { title: 'title', price: 'price_min', createdAt: 'created_at' } as const;

const OPTIONS_ATTRIBUTE = 'option_pairs';

/** Each facet but the options: its attribute, and the filters that are its own. */
const FACETS = {
  vendors: { attribute: 'vendor', own: ['vendor'] },
  productTypes: { attribute: 'product_type', own: ['productType'] },
  tags: { attribute: 'tags', own: ['tags'] },
  availability: { attribute: 'available', own: ['available'] },
  price: { attribute: 'price_min', own: ['priceMin', 'priceMax'] },
} as const satisfies Record<
  Exclude<keyof ProductFacets, 'options'>,
  { attribute: string; own: readonly (keyof ProductFilter)[] }
>;

type FacetName = keyof typeof FACETS;

const FACET_NAMES = Object.keys(FACETS) as FacetName[];

/** An option's name as facets group it: case aside, as the engine compares. */
function optionKey(name: string): string {
  return name.toLowerCase();
}

/** The options the filter asks for a value of. */
function filteredOptions(filter: ProductSearchFilter): readonly string[] {
  return [
    ...new Set(
      (filter.options ?? [])
        .filter(({ values }) => values.length > 0)
        .map(({ name }) => optionKey(name)),
    ),
  ];
}

function without(
  filter: ProductSearchFilter,
  keys: readonly (keyof ProductFilter)[],
  option: string | null = null,
): ProductSearchFilter {
  const kept: Record<string, unknown> = Object.fromEntries(
    Object.entries(filter).filter(([key]) => !(keys as readonly string[]).includes(key)),
  );
  if (option !== null && filter.options !== undefined) {
    kept.options = filter.options.filter(({ name }) => optionKey(name) !== option);
  }
  return kept;
}

/** Which request answers each facet: one per facet filtered by, one for all the others. */
interface FacetPlan {
  readonly requests: readonly FacetRequest[];
  readonly answeredBy: Readonly<Record<FacetName, number>>;
  /** The request of each option filtered by; the others are in the first request. */
  readonly optionsAnsweredBy: ReadonlyMap<string, number>;
}

/**
 * The requests that count every facet under all filters but its own. The first counts the facets
 * not filtered by, and the values of every option not filtered by; each facet and each option
 * filtered by has its own.
 */
function facetPlan(filter: ProductSearchFilter, q: string | undefined): FacetPlan {
  const used = (name: FacetName) =>
    (FACETS[name].own as readonly (keyof ProductFilter)[]).some((key) => filter[key] !== undefined);
  const filtered = FACET_NAMES.filter(used);
  const unfiltered = FACET_NAMES.filter((name) => !used(name));
  const options = filteredOptions(filter);
  const words = q === undefined ? {} : { q };
  const requests: FacetRequest[] = [
    {
      ...words,
      filter: without(
        filter,
        unfiltered.flatMap((name) => [...FACETS[name].own]),
      ),
      facets: [...unfiltered.map((name) => FACETS[name].attribute), OPTIONS_ATTRIBUTE],
    },
    ...filtered.map((name) => ({
      ...words,
      filter: without(filter, [...FACETS[name].own]),
      facets: [FACETS[name].attribute],
    })),
    ...options.map((option) => ({
      ...words,
      filter: without(filter, [], option),
      facets: [OPTIONS_ATTRIBUTE],
    })),
  ];
  return {
    requests,
    answeredBy: Object.fromEntries([
      ...unfiltered.map((name) => [name, 0]),
      ...filtered.map((name, index) => [name, 1 + index]),
    ]) as Record<FacetName, number>,
    optionsAnsweredBy: new Map(
      options.map((option, index) => [option, 1 + filtered.length + index]),
    ),
  };
}

function byCount(a: FacetValue, b: FacetValue): number {
  return b.count - a.count || (a.value < b.value ? -1 : 1);
}

function valuesOf(counts: Readonly<Record<string, number>> | undefined): FacetValue[] {
  return Object.entries(counts ?? {})
    .map(([value, count]) => ({ value, count }))
    .sort(byCount);
}

interface OptionGroup {
  /** As the most frequent of its values names it. */
  readonly name: string;
  readonly values: FacetValue[];
}

/** The `Name:Value` counts of the engine, by option. */
function optionGroups(
  counts: Readonly<Record<string, number>> | undefined,
): Map<string, OptionGroup> {
  const groups = new Map<string, OptionGroup>();
  const pairs = Object.entries(counts ?? {}).flatMap(([text, count]) => {
    const pair = parseOptionFilterValue(text);
    return pair === null ? [] : [{ ...pair, count }];
  });
  for (const { name, value, count } of pairs.sort((a, b) => b.count - a.count)) {
    const group = groups.get(optionKey(name)) ?? { name, values: [] };
    group.values.push({ value, count });
    groups.set(optionKey(name), group);
  }
  return groups;
}

function totalOf({ values }: OptionGroup): number {
  return values.reduce((sum, { count }) => sum + count, 0);
}

/** Exported by `index.ts`. Every method rejects when the engine does not answer. */
export class ProductFiltering {
  readonly #engine: Pick<SearchEngine, 'documentIds' | 'facets' | 'searchIds'>;
  readonly #index: string;

  constructor(engine: Pick<SearchEngine, 'documentIds' | 'facets' | 'searchIds'>, index: string) {
    this.#engine = engine;
    this.#index = index;
  }

  /** The active products of the collection that match, in the order asked for. */
  async matching(
    store: { readonly storeId: Uuid; readonly collectionId: Uuid },
    filter: ProductFilter,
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
      { offset, limit, ...sortOf(order) },
    );
    // Verified boundary: the index's primary key is the product's UUID.
    return ids as readonly Uuid[];
  }

  /**
   * The active products of the store that hold the words, the most relevant first unless `order`
   * says otherwise, and how many there are as the engine estimates it.
   */
  async search(
    storeId: Uuid,
    q: string,
    filter: ProductFilter,
    page: {
      readonly order: FilteredOrder | null;
      readonly offset: number;
      readonly limit: number;
    },
  ): Promise<{ readonly ids: readonly Uuid[]; readonly total: number }> {
    const { order, offset, limit } = page;
    const { ids, total } = await this.#engine.searchIds(this.#index, storeId, {
      q,
      filter: { ...filter, status: 'active' },
      ...sortOf(order),
      offset,
      limit,
    });
    // Verified boundary: the index's primary key is the product's UUID.
    return { ids: ids as readonly Uuid[], total };
  }

  /** The most relevant active products while a shopper types: the last word may be unfinished. */
  async suggest(storeId: Uuid, q: string, limit: number): Promise<readonly Uuid[]> {
    return (await this.search(storeId, q, {}, { order: null, offset: 0, limit })).ids;
  }

  /** What the active products of the scope that match can be filtered by; with `q`, of those. */
  async facets(scope: ProductScope, filter: ProductFilter, q?: string): Promise<ProductFacets> {
    const { requests, answeredBy, optionsAnsweredBy } = facetPlan(
      {
        ...filter,
        status: 'active',
        ...(scope.collectionId === undefined ? {} : { collectionId: scope.collectionId }),
      },
      q,
    );
    const answers = await this.#engine.facets(this.#index, scope.storeId, requests);
    const of = (name: FacetName): FacetCounts | undefined => answers[answeredBy[name]];
    const counts = (name: FacetName) => of(name)?.counts[FACETS[name].attribute];
    const price = of('price')?.ranges[FACETS.price.attribute];
    const options = optionGroups(answers[0]?.counts[OPTIONS_ATTRIBUTE]);
    for (const [option, request] of optionsAnsweredBy) {
      options.delete(option);
      const own = optionGroups(answers[request]?.counts[OPTIONS_ATTRIBUTE]).get(option);
      if (own !== undefined) options.set(option, own);
    }
    return {
      vendors: valuesOf(counts('vendors')),
      productTypes: valuesOf(counts('productTypes')),
      tags: valuesOf(counts('tags')),
      availability: {
        available: counts('availability')?.true ?? 0,
        unavailable: counts('availability')?.false ?? 0,
      },
      price: price === undefined ? null : { min: price.min, max: price.max },
      options: [...options.values()]
        .map((group) => ({ name: group.name, values: [...group.values].sort(byCount) }))
        .sort(
          (a, b) => totalOf(b) - totalOf(a) || (optionKey(a.name) < optionKey(b.name) ? -1 : 1),
        ),
    };
  }
}

function sortOf(order: FilteredOrder | null): { readonly sort?: readonly string[] } {
  return order === null ? {} : { sort: [`${SORT_ATTRIBUTES[order.by]}:${order.direction}`] };
}

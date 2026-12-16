// The product index's settings, as code (P2.5.1): the worker applies them when they differ from
// the engine's, and a full reindex builds its new index with them. Searchable attributes are in
// order of importance; filterable and sortable ones are sets. Facet values come most frequent first,
// so that a facet cut at its maximum keeps those that matter.

export interface IndexSettings {
  /** In order: the first decides first. */
  readonly rankingRules: readonly string[];
  readonly searchableAttributes: readonly string[];
  readonly filterableAttributes: readonly string[];
  readonly sortableAttributes: readonly string[];
  readonly faceting: FacetingSettings;
}

interface FacetingSettings {
  readonly maxValuesPerFacet: number;
  readonly sortFacetValuesBy: Readonly<Record<string, 'alpha' | 'count'>>;
}

export const PRODUCT_INDEX_SETTINGS: IndexSettings = Object.freeze({
  // The engine's own rules with `sort` first: a shopper who sorts by price gets prices in order,
  // and without a sort the rule does nothing, so results come by relevance.
  rankingRules: Object.freeze(['sort', 'words', 'typo', 'proximity', 'attribute', 'exactness']),
  searchableAttributes: Object.freeze(['title', 'vendor', 'product_type', 'tags', 'option_values']),
  filterableAttributes: Object.freeze([
    'store_id',
    'status',
    'available',
    'collection_ids',
    'vendor',
    'product_type',
    'tags',
    'option_pairs',
    'price_min',
    'price_max',
  ]),
  sortableAttributes: Object.freeze(['title', 'price_min', 'created_at', 'published_at']),
  faceting: Object.freeze({
    maxValuesPerFacet: 100,
    sortFacetValuesBy: Object.freeze({ '*': 'count' }),
  }),
});

function sameList(a: readonly unknown[] | null | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && a.every((item, index) => item === b[index]);
}

function sameSet(a: readonly unknown[] | null | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && b.every((item) => a.includes(item));
}

interface CurrentFaceting {
  readonly maxValuesPerFacet?: number | null | undefined;
  readonly sortFacetValuesBy?: Readonly<Record<string, string>> | null | undefined;
}

function sameFaceting(current: CurrentFaceting | null | undefined, wanted: FacetingSettings) {
  const order = current?.sortFacetValuesBy ?? {};
  const names = Object.keys(wanted.sortFacetValuesBy);
  return (
    current?.maxValuesPerFacet === wanted.maxValuesPerFacet &&
    Object.keys(order).length === names.length &&
    names.every((name) => order[name] === wanted.sortFacetValuesBy[name])
  );
}

/** Whether the engine's settings differ from `wanted` in what the code owns. */
export function settingsDiffer(
  current: {
    readonly rankingRules?: readonly unknown[] | null | undefined;
    readonly searchableAttributes?: readonly unknown[] | null | undefined;
    readonly filterableAttributes?: readonly unknown[] | null | undefined;
    readonly sortableAttributes?: readonly unknown[] | null | undefined;
    readonly faceting?: CurrentFaceting | null | undefined;
  },
  wanted: IndexSettings,
): boolean {
  return !(
    sameList(current.rankingRules, wanted.rankingRules) &&
    sameList(current.searchableAttributes, wanted.searchableAttributes) &&
    sameSet(current.filterableAttributes, wanted.filterableAttributes) &&
    sameSet(current.sortableAttributes, wanted.sortableAttributes) &&
    sameFaceting(current.faceting, wanted.faceting)
  );
}

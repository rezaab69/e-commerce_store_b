// The product index's settings, as code (P2.5.1): the worker applies them when they differ from
// the engine's, and a full reindex builds its new index with them. Searchable attributes are in
// order of importance; filterable and sortable ones are sets.

export interface IndexSettings {
  readonly searchableAttributes: readonly string[];
  readonly filterableAttributes: readonly string[];
  readonly sortableAttributes: readonly string[];
}

export const PRODUCT_INDEX_SETTINGS: IndexSettings = Object.freeze({
  searchableAttributes: Object.freeze(['title', 'vendor', 'product_type', 'tags', 'option_values']),
  filterableAttributes: Object.freeze([
    'store_id',
    'status',
    'available',
    'collection_ids',
    'vendor',
    'product_type',
    'tags',
    'option_values',
    'price_min',
    'price_max',
  ]),
  sortableAttributes: Object.freeze(['title', 'price_min', 'created_at', 'published_at']),
});

function sameList(a: readonly unknown[] | null | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && a.every((item, index) => item === b[index]);
}

function sameSet(a: readonly unknown[] | null | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && b.every((item) => a.includes(item));
}

/** Whether the engine's settings differ from `wanted` in what the code owns. */
export function settingsDiffer(
  current: { readonly [K in keyof IndexSettings]?: readonly unknown[] | null | undefined },
  wanted: IndexSettings,
): boolean {
  return !(
    sameList(current.searchableAttributes, wanted.searchableAttributes) &&
    sameSet(current.filterableAttributes, wanted.filterableAttributes) &&
    sameSet(current.sortableAttributes, wanted.sortableAttributes)
  );
}

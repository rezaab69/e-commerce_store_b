// What the Storefront API's query parameters ask for (API design §6.1, §10.3): filters, orders, and
// the places cursors name. A cursor comes from the client, so everything in it is checked.
import {
  type listStorefrontCollectionProducts,
  rangeOf,
  type RouteInput,
  type SortOrder,
} from '@sb/contracts';
import { type AppError, decodeTypeId, ID_PREFIXES, ok, type Result, type Uuid } from '@sb/core';
import { z } from 'zod';

import { type CursorValue, decodeCursor } from '../../../runtime/http/pagination.ts';
import type { ShownReference } from '../../catalog/index.ts';
import type { ProductFilter } from '../../search/index.ts';
import type { CollectionOrder, CollectionPosition } from '../application/storefront-reads.ts';

type Entity = 'product' | 'collection' | 'menu' | 'page' | 'blog' | 'article';

const LIST_POSITIONS = {
  createdAt: z.tuple([z.iso.datetime(), z.uuid()]),
  title: z.tuple([z.string(), z.uuid()]),
};

/** The order, the product's value in it, and the product. */
const AFTER_PRODUCT = z.union([
  z.tuple([z.enum(['title_asc', 'title_desc']), z.string(), z.uuid()]),
  z.tuple([z.enum(['created_asc', 'created_desc']), z.iso.datetime(), z.uuid()]),
  z.tuple([z.enum(['price_asc', 'price_desc']), z.int(), z.uuid()]),
  z.tuple([z.literal('manual'), z.int32(), z.uuid()]),
]);
const AT_OFFSET = z.tuple([z.int().positive()]);

/** A path names a resource by its identifier, or by its handle, which never contains `_`. */
export function referenceOf(entity: Entity, value: string): ShownReference {
  const decoded = decodeTypeId(ID_PREFIXES[entity], value);
  return decoded.ok ? { id: decoded.value } : { handle: value };
}

/** The identifiers as UUIDs; the contract checked their format. */
export function uuidsOf(entity: Entity, ids: readonly string[]): Uuid[] {
  return ids.flatMap((id) => {
    const decoded = decodeTypeId(ID_PREFIXES[entity], id);
    return decoded.ok ? [decoded.value] : [];
  });
}

interface ListQuery {
  readonly limit: number;
  readonly cursor?: string | undefined;
  readonly sort: SortOrder<'createdAt' | 'title'>;
}

type ListItem = Readonly<{ title: string; createdAt: Date; id: Uuid }>;

interface ListRequest {
  readonly sortKey: string;
  readonly request: {
    readonly limit: number;
    readonly sort: ListQuery['sort'];
    readonly after: { readonly value: Date | string; readonly id: Uuid } | null;
  };
  readonly positionOf: (item: ListItem) => readonly CursorValue[];
}

/**
 * What a list of products or collections reads: one more than the page, so that it tells whether
 * there is a next one, and how to name an item's place in the list.
 */
export function listRequest({ limit, cursor, sort }: ListQuery): Result<ListRequest, AppError> {
  const sortKey = `${sort.field}:${sort.direction}`;
  const decoded = decodeCursor(cursor, sortKey, LIST_POSITIONS[sort.field]);
  if (!decoded.ok) return decoded;
  const after = decoded.value;
  return ok({
    sortKey,
    request: {
      limit: limit + 1,
      sort,
      after:
        after === null
          ? null
          : {
              value: sort.field === 'title' ? after[0] : new Date(after[0]),
              // Verified boundary: the cursor's schema checked that the identifier is a UUID.
              id: after[1] as Uuid,
            },
    },
    positionOf: (item) => [
      sort.field === 'title' ? item.title : item.createdAt.toISOString(),
      item.id,
    ],
  });
}

type CollectionQuery = RouteInput<typeof listStorefrontCollectionProducts>['query'];

/** The values of each option a query names, its first spelling kept; names compare case aside. */
function optionsOf(
  pairs: readonly { readonly name: string; readonly value: string }[],
): NonNullable<ProductFilter['options']> {
  const options = new Map<string, { name: string; values: string[] }>();
  for (const { name, value } of pairs) {
    const option = options.get(name.toLowerCase()) ?? { name, values: [] };
    option.values.push(value);
    options.set(name.toLowerCase(), option);
  }
  return [...options.values()];
}

/** The filters of a collection's query or a search's, `null` when it has none. */
export function filterOf(query: CollectionQuery): ProductFilter | null {
  const price = rangeOf<'price', number>(query, 'price');
  // Amounts are whole minor units, so an exclusive bound is the next one.
  const priceMin = Math.max(price.gte ?? 0, price.gt === undefined ? 0 : price.gt + 1);
  const priceMax = Math.min(
    price.lte ?? Number.MAX_SAFE_INTEGER,
    price.lt === undefined ? Number.MAX_SAFE_INTEGER : price.lt - 1,
  );
  const filter: ProductFilter = {
    ...(query.available === undefined ? {} : { available: query.available }),
    ...(query.vendor === undefined ? {} : { vendor: query.vendor }),
    ...(query.productType === undefined ? {} : { productType: query.productType }),
    ...(query.tag === undefined ? {} : { tags: query.tag }),
    ...(query.option === undefined || query.option.length === 0
      ? {}
      : { options: optionsOf(query.option) }),
    ...(price.gte === undefined && price.gt === undefined ? {} : { priceMin }),
    ...(price.lte === undefined && price.lt === undefined ? {} : { priceMax }),
  };
  return Object.keys(filter).length === 0 ? null : filter;
}

/** The order a shopper chose, `null` for the collection's own. */
export function orderOf(sort: CollectionQuery['sort']): CollectionOrder {
  if (sort === undefined) return null;
  const descending = sort.startsWith('-');
  return {
    // Verified boundary: the contract's enum holds these fields, with and without `-`.
    by: (descending ? sort.slice(1) : sort) as 'title' | 'price' | 'createdAt',
    direction: descending ? 'desc' : 'asc',
  };
}

/**
 * A cursor belongs to its sort, its filters and, in search, its words: the offset of another
 * filter or search is another product.
 */
export function cursorKeyOf(
  sort: CollectionQuery['sort'],
  filter: ProductFilter | null,
  q?: string,
): string {
  const key = `${q === undefined ? '' : `${JSON.stringify(q)}|`}${sort ?? 'default'}`;
  return filter === null ? key : `${key}|${JSON.stringify(filter)}`;
}

export function cursorValuesOf(position: CollectionPosition): readonly CursorValue[] {
  return position.kind === 'after'
    ? [position.sortOrder, position.value, position.id]
    : [position.offset];
}

/** Where the cursor's page starts; `null` for the first page. */
export function positionOf(
  cursor: string | undefined,
  key: string,
  filtered: boolean,
): Result<CollectionPosition | null, AppError> {
  if (filtered) {
    const at = decodeCursor(cursor, key, AT_OFFSET);
    if (!at.ok) return at;
    return ok(at.value === null ? null : { kind: 'offset', offset: at.value[0] });
  }
  const after = decodeCursor(cursor, key, AFTER_PRODUCT);
  if (!after.ok) return after;
  if (after.value === null) return ok(null);
  const [sortOrder, value, id] = after.value;
  // Verified boundary: the cursor's schema checked that the identifier is a UUID.
  return ok({ kind: 'after', sortOrder, value, id: id as Uuid });
}

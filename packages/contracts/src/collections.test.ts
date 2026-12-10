import { describe, expect, it } from 'vitest';

import { listProducts } from './catalog.ts';
import {
  COLLECTION_PRODUCTS_MAX,
  COLLECTION_ROUTES,
  COLLECTION_RULES_MAX,
  CollectionRule,
  CreateCollectionRequest,
  listCollections,
  previewCollectionRules,
  SetCollectionProductsRequest,
  UpdateCollectionRequest,
} from './collections.ts';
import { collectionCreated, collectionDeleted, collectionUpdated } from './events/catalog.ts';
import { EVENT_CATALOG } from './events/index.ts';
import { requiresIfMatch } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

const COLLECTION = 'col_01m9dj39pqe16r03hdsakkpr6p';
const PRODUCT = 'prod_01m9dj39pqe16r03hdsakkpr6p';

describe('the collection routes (API design §10.2)', () => {
  it('are registered, behind the collection permissions, with If-Match on changes', () => {
    const base = '/admin/v1/stores/{storeId}/collections';
    expect(
      COLLECTION_ROUTES.map(({ method, path, permission }) => [method, path, permission]),
    ).toEqual([
      ['GET', base, 'collections:read'],
      ['POST', base, 'collections:write'],
      ['GET', `${base}/{collectionId}`, 'collections:read'],
      ['PATCH', `${base}/{collectionId}`, 'collections:write'],
      ['DELETE', `${base}/{collectionId}`, 'collections:delete'],
      ['GET', `${base}/{collectionId}/products`, 'collections:read'],
      ['PUT', `${base}/{collectionId}/products`, 'collections:write'],
      ['GET', `${base}/rule-matches`, 'collections:read'],
    ]);
    expect(COLLECTION_ROUTES.map(requiresIfMatch)).toEqual([
      false,
      false,
      false,
      true,
      true,
      false,
      true,
      false,
    ]);
    expect(COLLECTION_ROUTES.map((route) => ('audit' in route ? route.audit : undefined))).toEqual([
      undefined,
      'collection.created',
      undefined,
      'collection.updated',
      'collection.deleted',
      undefined,
      'collection.products_set',
      undefined,
    ]);
    expect(ROUTE_CONTRACTS).toEqual(expect.arrayContaining([...COLLECTION_ROUTES]));
  });

  it('list by title, kind and a sort', () => {
    expect(
      listCollections.query.parse({ sort: 'title', q: ' lamps ', kind: 'automated' }),
    ).toMatchObject({ sort: { field: 'title', direction: 'asc' }, q: 'lamps', kind: 'automated' });
    expect(listCollections.query.parse({})).toMatchObject({
      sort: { field: 'updatedAt', direction: 'desc' },
    });
    expect(listCollections.query.safeParse({ kind: 'smart' }).success).toBe(false);
  });

  it('let the product list filter by collection', () => {
    expect(listProducts.query.parse({ collectionId: COLLECTION })).toMatchObject({
      collectionId: COLLECTION,
    });
    expect(listProducts.query.safeParse({ collectionId: PRODUCT }).success).toBe(false);
  });
});

describe('collection rules (CAT-005)', () => {
  it('pair each field with the relations that fit it', () => {
    const valid = [
      { field: 'tag', relation: 'equals', value: 'summer' },
      { field: 'title', relation: 'contains', value: 'lamp' },
      { field: 'vendor', relation: 'starts_with', value: 'Ac' },
      { field: 'productType', relation: 'ends_with', value: 'ware' },
      { field: 'price', relation: 'less_than', value: 5_000 },
      { field: 'stock', relation: 'greater_than', value: -2 },
    ];
    for (const rule of valid) expect(CollectionRule.parse(rule)).toEqual(rule);

    const invalid = [
      { field: 'tag', relation: 'contains', value: 'summer' },
      { field: 'title', relation: 'greater_than', value: 'a' },
      { field: 'price', relation: 'equals', value: '5' },
      { field: 'price', relation: 'less_than', value: -1 },
      { field: 'price', relation: 'less_than', value: 1.5 },
      { field: 'tag', relation: 'equals', value: '' },
      { field: 'color', relation: 'equals', value: 'red' },
      { field: 'tag', relation: 'equals', value: 'x', extra: true },
    ];
    for (const rule of invalid)
      expect(CollectionRule.safeParse(rule).success, JSON.stringify(rule)).toBe(false);
  });
});

describe('collection requests', () => {
  it('default to a manual, unpublished collection matching all rules', () => {
    expect(CreateCollectionRequest.parse({ title: ' Lamps ' })).toMatchObject({
      title: 'Lamps',
      kind: 'manual',
      rulesMatch: 'all',
      published: false,
    });
  });

  it('bound rules and picked products, and keep the kind fixed', () => {
    const rule = { field: 'tag', relation: 'equals', value: 'x' };
    expect(
      CreateCollectionRequest.safeParse({
        title: 'A',
        kind: 'automated',
        rules: Array.from({ length: COLLECTION_RULES_MAX + 1 }, () => rule),
      }).success,
    ).toBe(false);
    expect(
      SetCollectionProductsRequest.safeParse({
        productIds: Array.from({ length: COLLECTION_PRODUCTS_MAX + 1 }, () => PRODUCT),
      }).success,
    ).toBe(false);
    expect(SetCollectionProductsRequest.safeParse({ productIds: [COLLECTION] }).success).toBe(
      false,
    );
    // Like every request, unknown fields are dropped: the kind cannot change.
    expect(UpdateCollectionRequest.parse({ kind: 'automated' })).toEqual({});
  });
});

describe('the rule builder’s preview (P2.6.3)', () => {
  const query = previewCollectionRules.query;

  it('reads the rules from JSON, and matches all of them by default', () => {
    expect(
      query.parse({ rules: JSON.stringify([{ field: 'tag', relation: 'equals', value: 'x' }]) }),
    ).toEqual({ rules: [{ field: 'tag', relation: 'equals', value: 'x' }], rulesMatch: 'all' });
  });

  it('refuses text that is not JSON, rules that are not rules, and too many', () => {
    expect(query.safeParse({ rules: '[{' }).success).toBe(false);
    expect(query.safeParse({ rules: '[{"field":"colour"}]' }).success).toBe(false);
    const rule = { field: 'tag', relation: 'equals', value: 'x' };
    expect(query.safeParse({ rules: JSON.stringify(Array(61).fill(rule)) }).success).toBe(false);
  });
});

describe('collection events (API design §11.2)', () => {
  it('are in the catalog, naming the collection, its handle and kind', () => {
    const data = { collectionId: COLLECTION, handle: 'lamps', kind: 'manual' };
    for (const event of [collectionCreated, collectionUpdated, collectionDeleted]) {
      expect(EVENT_CATALOG).toContain(event);
      expect(event).toMatchObject({ version: 1, aggregate: 'collection' });
      expect(event.data.parse(data)).toEqual(data);
    }
  });
});

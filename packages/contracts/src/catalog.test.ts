import { describe, expect, it } from 'vitest';

import {
  CATALOG_ROUTES,
  CreateProductRequest,
  DuplicateProductRequest,
  Handle,
  listProducts,
  PRODUCT_OPTIONS_MAX,
  PRODUCT_VARIANTS_CEILING,
  UpdateProductRequest,
  VariantInput,
} from './catalog.ts';
import { productCreated, productDeleted, productUpdated } from './events/catalog.ts';
import { requiresIfMatch } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

const PRODUCT = 'prod_01m9dj39pqe16r03hdsakkpr6p';

describe('the product routes (API design §10.2)', () => {
  it('are registered, behind the product permissions, with If-Match on changes', () => {
    expect(
      CATALOG_ROUTES.map(({ method, path, permission }) => [method, path, permission]),
    ).toEqual([
      ['GET', '/admin/v1/stores/{storeId}/products', 'products:read'],
      ['POST', '/admin/v1/stores/{storeId}/products', 'products:write'],
      ['GET', '/admin/v1/stores/{storeId}/products/{productId}', 'products:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/products/{productId}', 'products:write'],
      ['DELETE', '/admin/v1/stores/{storeId}/products/{productId}', 'products:delete'],
      ['POST', '/admin/v1/stores/{storeId}/products/{productId}/duplicate', 'products:write'],
    ]);
    expect(CATALOG_ROUTES.map(requiresIfMatch)).toEqual([false, false, false, true, true, false]);
    expect(CATALOG_ROUTES.map((route) => ('audit' in route ? route.audit : undefined))).toEqual([
      undefined,
      'product.created',
      undefined,
      'product.updated',
      'product.deleted',
      'product.duplicated',
    ]);
    expect(ROUTE_CONTRACTS).toEqual(expect.arrayContaining([...CATALOG_ROUTES]));
  });

  it('list with sorts, filters and expansions', () => {
    const query = listProducts.query.parse({
      sort: '-title',
      q: ' linen ',
      status: 'active',
      tag: 'summer',
      expand: 'variants,media',
    });
    expect(query).toMatchObject({
      sort: { field: 'title', direction: 'desc' },
      q: 'linen',
      status: 'active',
      expand: ['variants', 'media'],
    });
    expect(listProducts.query.parse({}).sort).toEqual({ field: 'updatedAt', direction: 'desc' });
    expect(listProducts.query.safeParse({ sort: 'price' }).success).toBe(false);
    expect(listProducts.query.safeParse({ expand: 'orders' }).success).toBe(false);
  });
});

describe('handles (CAT-001)', () => {
  it('are lowercase words of any script joined by single hyphens', () => {
    expect(Handle.parse(' Linen-Shirt ')).toBe('linen-shirt');
    expect(Handle.parse('قميص-كتان')).toBe('قميص-كتان');
    expect(Handle.parse('größe-l-2')).toBe('größe-l-2');
    for (const bad of [
      '',
      'linen shirt',
      'linen--shirt',
      '-linen',
      'linen-',
      'linen_shirt',
      'a/b',
    ]) {
      expect(Handle.safeParse(bad).success, bad).toBe(false);
    }
    expect(Handle.safeParse('a'.repeat(256)).success).toBe(false);
  });
});

describe('product requests (CAT-001, CAT-002)', () => {
  it('need only a title, and are drafts unless said otherwise', () => {
    expect(CreateProductRequest.parse({ title: ' Linen Shirt ' })).toEqual({
      title: 'Linen Shirt',
      status: 'draft',
    });
    expect(CreateProductRequest.safeParse({ title: '  ' }).success).toBe(false);
    expect(DuplicateProductRequest.parse({})).toEqual({ status: 'draft' });
  });

  it('have at most three options, each with values', () => {
    const option = (name: string) => ({ name, values: ['A'] });
    expect(
      UpdateProductRequest.safeParse({
        options: Array.from({ length: PRODUCT_OPTIONS_MAX }, (_, index) =>
          option(`O${String(index)}`),
        ),
      }).success,
    ).toBe(true);
    expect(
      UpdateProductRequest.safeParse({
        options: Array.from({ length: PRODUCT_OPTIONS_MAX + 1 }, (_, index) =>
          option(`O${String(index)}`),
        ),
      }).success,
    ).toBe(false);
    expect(
      UpdateProductRequest.safeParse({ options: [{ name: 'Size', values: [] }] }).success,
    ).toBe(false);
  });

  it('carry no negative or fractional prices, and a bounded number of variants', () => {
    expect(VariantInput.safeParse({ price: { amount: 1999 } }).success).toBe(true);
    for (const amount of [-1, 19.99]) {
      expect(VariantInput.safeParse({ price: { amount } }).success, String(amount)).toBe(false);
      expect(VariantInput.safeParse({ compareAtPrice: { amount } }).success).toBe(false);
      expect(VariantInput.safeParse({ cost: { amount } }).success).toBe(false);
    }
    expect(VariantInput.safeParse({ weightGrams: -1 }).success).toBe(false);
    expect(UpdateProductRequest.safeParse({ variants: [] }).success).toBe(false);
    expect(
      UpdateProductRequest.safeParse({
        variants: Array.from({ length: PRODUCT_VARIANTS_CEILING + 1 }, () => ({})),
      }).success,
    ).toBe(false);
  });

  it('name variants and media by their TypeIDs', () => {
    expect(VariantInput.safeParse({ id: PRODUCT }).success).toBe(false);
    expect(UpdateProductRequest.safeParse({ media: [PRODUCT] }).success).toBe(false);
  });
});

describe('the product events (API design §11.2)', () => {
  it('carry the product, its handle and, unless deleted, its status', () => {
    const data = { productId: PRODUCT, handle: 'linen-shirt', status: 'active' };
    expect(productCreated.data.parse(data)).toEqual(data);
    expect(productUpdated.data.parse(data)).toEqual(data);
    expect(productDeleted.data.parse({ productId: PRODUCT, handle: 'linen-shirt' })).toEqual({
      productId: PRODUCT,
      handle: 'linen-shirt',
    });
    expect([productCreated, productUpdated, productDeleted].map(({ type }) => type)).toEqual([
      'product.created',
      'product.updated',
      'product.deleted',
    ]);
  });
});

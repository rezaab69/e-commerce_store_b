import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { checkResponse } from './contract-check.ts';
import { buildOpenApiDocument } from './openapi.ts';
import { Problem } from './problem.ts';
import { createPublishableKey } from './publishable-keys.ts';
import { parseRouteInput } from './request.ts';
import { defineRoute } from './route.ts';
import {
  getStorefrontProduct,
  listStorefrontCollectionProducts,
  listStorefrontProducts,
  listStorefrontSitemapEntries,
  optionFilterValue,
  parseOptionFilterValue,
  searchStorefrontProducts,
  STOREFRONT_ROUTES,
  suggestStorefrontSearch,
} from './storefront.ts';

const PRODUCT_A = 'prod_01h455vb4pex5vsknk084sn02q';
const PRODUCT_B = 'prod_01h455vb4pex5vsknk084sn02r';

function queryOf(
  route:
    | typeof listStorefrontProducts
    | typeof listStorefrontCollectionProducts
    | typeof searchStorefrontProducts
    | typeof suggestStorefrontSearch,
  query: Record<string, unknown>,
) {
  return parseRouteInput(route, {
    params: { collectionHandle: 'lamps' },
    query,
    body: undefined,
    ifMatch: undefined,
  });
}

describe('the Storefront API contracts', () => {
  it('are all cacheable reads that declare what a request without a store gets', () => {
    for (const route of STOREFRONT_ROUTES) {
      expect(route.method).toBe('GET');
      expect(route.cacheable, route.operationId).toBe(true);
      expect(Object.keys(route.responses)).toEqual(expect.arrayContaining(['401', '403', '404']));
    }
  });

  it('reads a list of identifiers in order, each once', () => {
    const input = queryOf(listStorefrontProducts, {
      ids: `${PRODUCT_B}, ${PRODUCT_A},${PRODUCT_B}`,
    });

    expect(input).toMatchObject({ ok: true, value: { query: { ids: [PRODUCT_B, PRODUCT_A] } } });
  });

  it.each([
    ['an identifier of another kind', { ids: 'col_01h455vb4pex5vsknk084sn02q' }],
    ['too many', { ids: Array.from({ length: 101 }, (_, n) => `prod_${String(n)}`).join(',') }],
    ['an unknown sort', { sort: 'vendor' }],
  ])('refuses %s', (_, query) => {
    expect(queryOf(listStorefrontProducts, query)).toMatchObject({
      ok: false,
      error: { code: 'validation_error' },
    });
  });

  it('reads a filter given once or several times', () => {
    const input = queryOf(listStorefrontCollectionProducts, {
      vendor: 'Acme',
      tag: ['sale', ' new ', 'sale'],
      available: 'true',
      'price[gte]': '1000',
      facets: 'true',
    });

    expect(input).toMatchObject({
      ok: true,
      value: {
        query: {
          vendor: ['Acme'],
          tag: ['sale', 'new'],
          available: true,
          'price[gte]': 1000,
          facets: true,
        },
      },
    });
  });

  it('reads an option filter as its option and value, whatever either holds', () => {
    const odd = optionFilterValue('Fit: slim \\ wide', 'a:b');
    const input = queryOf(listStorefrontCollectionProducts, {
      option: [optionFilterValue('Color', 'Red'), ' Size : L ', odd],
    });

    expect(odd).toBe('Fit\\: slim \\\\ wide:a:b');
    expect(parseOptionFilterValue(odd)).toEqual({ name: 'Fit: slim \\ wide', value: 'a:b' });
    expect(input).toMatchObject({
      ok: true,
      value: {
        query: {
          option: [
            { name: 'Color', value: 'Red' },
            { name: 'Size', value: 'L' },
            { name: 'Fit: slim \\ wide', value: 'a:b' },
          ],
        },
      },
    });
  });

  it.each([
    ['no separator', 'Red'],
    ['no option', ':Red'],
    ['no value', 'Color: '],
    ['only an escaped separator', 'Color\\:Red'],
  ])('refuses an option filter with %s', (_, option) => {
    expect(parseOptionFilterValue(option)).toBeNull();
    expect(queryOf(listStorefrontCollectionProducts, { option })).toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'option[0]' }] },
    });
  });

  it('searches with the filters of a collection, and asks for the words', () => {
    expect(
      queryOf(searchStorefrontProducts, { q: ' lantern ', vendor: 'Acme', sort: '-price' }),
    ).toMatchObject({
      ok: true,
      value: { query: { q: 'lantern', vendor: ['Acme'], sort: '-price', facets: false } },
    });
    for (const query of [{}, { q: '  ' }, { q: 'x'.repeat(201) }]) {
      expect(queryOf(searchStorefrontProducts, query)).toMatchObject({ ok: false });
    }
  });

  it('suggests a few of each kind, ten at most', () => {
    expect(queryOf(suggestStorefrontSearch, { q: 'lan' })).toMatchObject({
      ok: true,
      value: { query: { q: 'lan', limit: 4 } },
    });
    expect(queryOf(suggestStorefrontSearch, { q: 'lan', limit: '11' })).toMatchObject({
      ok: false,
    });
  });

  it('documents the validators, the cache tags and 304', () => {
    const document = buildOpenApiDocument('storefront', [getStorefrontProduct], { version: '1' });
    const operation = (
      document.paths as Record<string, { get: { responses: object; parameters: object[] } }>
    )['/storefront/v1/products/{productHandle}']?.get;

    expect(operation?.responses).toMatchObject({
      200: { headers: { ETag: {}, 'X-Cache-Tags': {} } },
      304: { description: 'Not Modified' },
    });
    expect(operation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'If-None-Match', in: 'header' }),
        expect.objectContaining({ name: 'X-Publishable-Key', in: 'header' }),
      ]),
    );
  });
});

describe('cacheable routes', () => {
  const definition = {
    operationId: 'getThing',
    surface: 'storefront',
    method: 'GET',
    path: '/storefront/v1/thing',
    summary: 'Get a thing',
    responses: { 200: z.object({ id: z.string() }), 401: Problem, 403: Problem, 404: Problem },
  } as const;
  const route = defineRoute({ ...definition, cacheable: true });
  const ok = { status: 200, contentType: 'application/json', body: { id: 'a' } };

  it('are reads of the Storefront API only', () => {
    expect(() => defineRoute({ ...definition, method: 'POST', cacheable: true })).toThrow(
      /cacheable/,
    );
    expect(() => defineRoute({ ...definition, responses: { 200: z.object({}) } })).toThrow(/401/);
  });

  it('answer with an ETag, or 304 without a body', () => {
    expect(checkResponse(route, { ...ok, etag: 'W/"abc"' })).toEqual([]);
    expect(checkResponse(route, { ...ok, etag: null })).toEqual([
      'getThing 200: a cacheable response must have an ETag',
    ]);
    const unchanged = { status: 304, contentType: null, etag: 'W/"abc"', body: undefined };
    expect(checkResponse(route, unchanged)).toEqual([]);
    expect(checkResponse(route, { ...unchanged, body: { id: 'a' } })).toHaveLength(1);
    expect(checkResponse(defineRoute(definition), unchanged)).toHaveLength(1);
  });
});

describe('createPublishableKey', () => {
  const body = createPublishableKey.body;

  it('takes origins without a path, lowercased, and none by default', () => {
    expect(body.parse({ name: ' Next.js shop ' })).toEqual({
      name: 'Next.js shop',
      allowedOrigins: [],
    });
    expect(
      body.parse({
        name: 'a',
        allowedOrigins: ['HTTPS://Shop.example.com', 'http://localhost:3000'],
      }),
    ).toMatchObject({ allowedOrigins: ['https://shop.example.com', 'http://localhost:3000'] });
  });

  it.each(['shop.example.com', 'https://shop.example.com/', 'ftp://a.com', 'https://*.a.com', '*'])(
    'refuses %s as an origin',
    (origin) => {
      expect(body.safeParse({ name: 'a', allowedOrigins: [origin] }).success).toBe(false);
    },
  );
});

describe('the sitemap pages (P3.8.3)', () => {
  function sitemapInput(resource: string, query: Record<string, unknown>) {
    return parseRouteInput(listStorefrontSitemapEntries, {
      params: { resource },
      query,
      body: undefined,
      ifMatch: undefined,
    });
  }

  it('start at the first page', () => {
    expect(sitemapInput('products', {})).toMatchObject({
      ok: true,
      value: { params: { resource: 'products' }, query: { page: 1 } },
    });
    expect(sitemapInput('collections', { page: '3' })).toMatchObject({
      ok: true,
      value: { query: { page: 3 } },
    });
  });

  it.each([
    ['a resource without a sitemap', 'menus', {}],
    ['a page before the first', 'products', { page: '0' }],
    ['a page that is no number', 'products', { page: 'two' }],
  ])('refuse %s', (_what, resource, query) => {
    expect(sitemapInput(resource, query)).toMatchObject({ ok: false });
  });
});

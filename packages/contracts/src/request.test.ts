import { InvariantError } from '@sb/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { formatIssuePath, parseRouteInput, serializeResponse } from './request.ts';
import { defineRoute } from './route.ts';

const Variant = z.object({ sku: z.string(), price: z.object({ amount: z.int().min(0) }) });

const updateProduct = defineRoute({
  operationId: 'updateProduct',
  surface: 'admin',
  method: 'PATCH',
  path: '/admin/v1/stores/{storeId}/products/{productId}',
  summary: 'Update a product',
  permission: 'products:write',
  audit: 'product.changed',
  params: z.object({ storeId: z.string().startsWith('store_'), productId: z.string() }),
  query: z.object({ notify: z.stringbool().default(false) }),
  body: z.object({ title: z.string().min(1).optional(), variants: z.array(Variant).optional() }),
  responses: {
    200: z.object({ id: z.string(), title: z.string() }),
    401: z.unknown(),
    403: z.unknown(),
    404: z.unknown(),
  },
});

const getHealth = defineRoute({
  operationId: 'getHealth',
  surface: 'system',
  method: 'GET',
  path: '/healthz',
  summary: 'Liveness',
  responses: { 200: z.object({ status: z.literal('ok') }) },
});

const removeProduct = defineRoute({
  operationId: 'removeProduct',
  surface: 'admin',
  method: 'DELETE',
  path: '/admin/v1/products/{productId}',
  summary: 'Remove a product',
  permission: 'account',
  audit: 'product.changed',
  params: z.object({ productId: z.string() }),
  responses: { 204: null },
});

const valid = {
  params: { storeId: 'store_1', productId: 'prod_1' },
  query: { notify: 'true' },
  body: { title: 'Linen shirt' },
};

describe('parseRouteInput', () => {
  it('returns the parsed parameters, query and body', () => {
    const result = parseRouteInput(updateProduct, valid);

    expect(result).toEqual({
      ok: true,
      value: {
        params: { storeId: 'store_1', productId: 'prod_1' },
        query: { notify: true },
        body: { title: 'Linen shirt' },
      },
    });
  });

  it('applies defaults and drops undeclared fields', () => {
    const result = parseRouteInput(updateProduct, {
      ...valid,
      query: { unknown: 'x' },
      body: { title: 'Shirt', price: 5 },
    });

    expect(result.ok && result.value.query).toEqual({ notify: false });
    expect(result.ok && result.value.body).toEqual({ title: 'Shirt' });
  });

  it('answers not_found for an invalid path parameter, which no resource can have', () => {
    const result = parseRouteInput(updateProduct, {
      ...valid,
      params: { storeId: 'shop_1', productId: 'prod_1' },
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe('not_found');
    expect(!result.ok && result.error.issues).toEqual([]);
  });

  it('refuses the NUL character in an address, which no text in the database holds', () => {
    const list = defineRoute({
      operationId: 'listThings',
      surface: 'admin',
      method: 'GET',
      path: '/admin/v1/things/{thing}',
      summary: 'List',
      permission: 'account',
      params: z.object({ thing: z.string() }),
      query: z.object({ q: z.string().optional(), tag: z.array(z.string()).optional() }),
      responses: { 200: z.object({}) },
    });
    const codeAndPaths = (raw: { params: unknown; query: unknown }) => {
      const result = parseRouteInput(list, { ...raw, body: undefined });
      return result.ok ? 'ok' : [result.error.code, ...result.error.issues.map(({ path }) => path)];
    };

    expect(codeAndPaths({ params: { thing: 'a\0' }, query: {} })).toEqual(['not_found']);
    expect(codeAndPaths({ params: { thing: 'a' }, query: { q: '\0', tag: ['x', 'y\0'] } })).toEqual(
      ['validation_error', 'q', 'tag'],
    );
    expect(codeAndPaths({ params: { thing: 'a' }, query: { q: 'b', other: '\0' } })).toBe('ok');
  });

  it('reports every invalid query and body field at once, by path', () => {
    const result = parseRouteInput(updateProduct, {
      ...valid,
      query: { notify: 'perhaps' },
      body: { title: '', variants: [{ sku: 'A', price: { amount: -1 } }] },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('validation_error');
    expect(result.error.issues.map(({ path, code }) => ({ path, code }))).toEqual([
      { path: 'notify', code: 'invalid_value' },
      { path: 'title', code: 'too_small' },
      { path: 'variants[0].price.amount', code: 'too_small' },
    ]);
    for (const issue of result.error.issues) {
      expect(issue.message.length).toBeGreaterThan(0);
    }
  });

  it('reports a body of the wrong type at the empty path', () => {
    const result = parseRouteInput(updateProduct, { ...valid, body: [1, 2] });

    expect(!result.ok && result.error.issues.map(({ path }) => path)).toEqual(['']);
  });

  it('gives a route without parameters, query or body an empty input', () => {
    const result = parseRouteInput(getHealth, { params: {}, query: { a: '1' }, body: { b: 2 } });

    expect(result).toEqual({ ok: true, value: { params: {}, query: {}, body: undefined } });
  });

  it('treats missing parameters and query as empty objects', () => {
    const result = parseRouteInput(updateProduct, {
      params: undefined,
      query: undefined,
      body: undefined,
    });

    expect(!result.ok && result.error.code).toBe('not_found');
  });
});

describe('serializeResponse', () => {
  it('returns the body as its schema outputs it, without undeclared fields', () => {
    expect(
      serializeResponse(updateProduct, 200, { id: 'prod_1', title: 'Shirt', secret: 'x' }),
    ).toEqual({ id: 'prod_1', title: 'Shirt' });
  });

  it('returns nothing for a status without a body', () => {
    expect(serializeResponse(removeProduct, 204, undefined)).toBeUndefined();
  });

  it('throws a defect, naming paths but no values, when the body breaks the contract', () => {
    const serialize = (): unknown =>
      serializeResponse(updateProduct, 200, { id: 'prod_1', title: 42 });

    expect(serialize).toThrow(InvariantError);
    expect(serialize).toThrow(/updateProduct.*200.*title/);
    expect(serialize).not.toThrow(/42/);
  });

  it('throws a defect for a status the route does not declare', () => {
    expect(() => serializeResponse(updateProduct, 201, {})).toThrow(/declares no 201 response/);
  });

  it('throws a defect for a body on a status that has none', () => {
    expect(() => serializeResponse(removeProduct, 204, { id: 'x' })).toThrow(/no body/);
  });
});

describe('formatIssuePath', () => {
  it.each<[readonly PropertyKey[], string]>([
    [[], ''],
    [['title'], 'title'],
    [['variants', 0, 'price', 'amount'], 'variants[0].price.amount'],
    [[2, 'sku'], '[2].sku'],
    [[Symbol.for('key')], 'Symbol(key)'],
  ])('formats %j as %s', (path, expected) => {
    expect(formatIssuePath(path)).toBe(expected);
  });
});

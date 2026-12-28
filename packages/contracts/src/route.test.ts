import { InvariantError } from '@sb/core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import {
  deprecationHeadersOf,
  defineRoute,
  type RouteDefinition,
  type RouteInput,
  type RouteReplyBody,
  type RouteResponseBody,
  storeScopeOf,
  worksOutOfService,
} from './route.ts';

const Product = z.object({ id: z.string(), title: z.string() });
const Problem = z.object({ code: z.string() });

const getProduct = {
  operationId: 'getProduct',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/products/{productId}',
  summary: 'Get a product',
  permission: 'products:read',
  params: z.object({ storeId: z.string(), productId: z.string() }),
  responses: { 200: Product, 401: Problem, 403: Problem, 404: Problem },
} as const satisfies RouteDefinition;

/** Fields of a definition, any of which a case may replace or remove. */
type DefinitionChanges = { readonly [K in keyof RouteDefinition]?: RouteDefinition[K] | undefined };

/** Defines `getProduct` with some fields replaced, for the cases the types cannot rule out. */
function variant(changes: DefinitionChanges): () => unknown {
  // Verified boundary: an inconsistent definition, as a caller without the types could write.
  return () => defineRoute({ ...getProduct, ...changes } as RouteDefinition);
}

describe('defineRoute', () => {
  it('returns a frozen contract that knows its success status', () => {
    const route = defineRoute(getProduct);

    expect(route.successStatus).toBe(200);
    expect(route.path).toBe(getProduct.path);
    expect(Object.isFrozen(route)).toBe(true);
  });

  it('accepts a route without a response body', () => {
    const route = defineRoute({
      operationId: 'deleteProduct',
      surface: 'admin',
      method: 'DELETE',
      path: '/admin/v1/stores/{storeId}/products/{productId}',
      summary: 'Delete a product',
      permission: 'products:delete',
      audit: 'product.changed',
      params: getProduct.params,
      responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
    });

    expect(route.successStatus).toBe(204);
  });

  it('accepts system routes outside every surface base path, and webhook routes', () => {
    expect(
      defineRoute({
        operationId: 'getHealth',
        surface: 'system',
        method: 'GET',
        path: '/healthz',
        summary: 'Liveness',
        responses: { 200: Product },
      }).surface,
    ).toBe('system');
    expect(
      defineRoute({
        operationId: 'receivePaymentNotification',
        surface: 'webhooks',
        method: 'POST',
        path: '/webhooks/payments/{provider}/{configId}',
        summary: 'Payment notification',
        params: z.object({ provider: z.string(), configId: z.string() }),
        body: z.unknown(),
        responses: { 202: null },
      }).successStatus,
    ).toBe(202);
  });

  it.each<[string, DefinitionChanges, RegExp]>([
    ['an operation ID that is not camelCase', { operationId: 'get-product' }, /camelCase/],
    ['an empty summary', { summary: '  ' }, /summary/],
    ['a trailing slash', { path: '/admin/v1/stores/{storeId}/products/{productId}/' }, /segment/],
    [
      'an upper-case segment',
      { path: '/admin/v1/Stores/{storeId}/products/{productId}' },
      /segment/,
    ],
    ['a placeholder that is not camelCase', { path: '/admin/v1/stores/{store_id}' }, /segment/],
    ['a placeholder used twice', { path: '/admin/v1/stores/{storeId}/{storeId}' }, /twice/],
    ['a path outside its surface', { path: '/storefront/v1/products/{productId}' }, /surface/],
    [
      'a system route inside another surface',
      { surface: 'system', path: '/admin/v1/stores/{storeId}/products/{productId}' },
      /surface/,
    ],
    [
      'a placeholder without a parameter schema',
      { params: z.object({ storeId: z.string() }) },
      /productId/,
    ],
    [
      'a parameter schema without a placeholder',
      { params: z.object({ storeId: z.string(), productId: z.string(), extra: z.string() }) },
      /extra/,
    ],
    ['no success response', { responses: { 404: Problem } }, /exactly one success/],
    ['two success responses', { responses: { 200: Product, 201: Product } }, /exactly one success/],
    ['a 204 response with a body', { responses: { 204: Product } }, /204/],
    ['a missing body on a status other than 204', { responses: { 200: null } }, /null/],
    ['a body on a GET route', { body: Product }, /body/],
    [
      'a store route that does not declare 404',
      { responses: { 200: Product, 401: Problem, 403: Problem } },
      /declare 401 and 404/,
    ],
    [
      'a store route that does not declare 401',
      { responses: { 200: Product, 404: Problem } },
      /declare 401 and 404/,
    ],
    [
      'a store route that does not declare 403',
      { responses: { 200: Product, 401: Problem, 404: Problem } },
      /declare 403/,
    ],
    ['an Admin API route without a permission', { permission: undefined }, /permission/],
    [
      'a store route that declares the account permission',
      { permission: 'account' },
      /permission of the catalog/,
    ],
    [
      'a store route with a permission outside the catalog',
      // Verified boundary: a route defined without the types, as a JavaScript caller could.
      { permission: 'products:sell' as NonNullable<RouteDefinition['permission']> },
      /permission of the catalog/,
    ],
    [
      'an account route that declares a permission of a store',
      { path: '/admin/v1/me', params: undefined, permission: 'store:read' },
      /account permission/,
    ],
    [
      'a changing Admin API route without its audit action',
      { method: 'DELETE', responses: { 204: null, 401: Problem, 403: Problem, 404: Problem } },
      /audit action/,
    ],
    ['an audit action on a GET route', { audit: 'product.read' }, /only changing/],
    ['a GET route that says it changes nothing', { changesNothing: true }, /only a POST/],
    [
      'an audit action that is not <resource>.<verb>',
      {
        method: 'DELETE',
        audit: 'Product deleted',
        responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
      },
      /<resource>\.<past-tense verb>/,
    ],
    [
      'an audit action on a route outside the Admin API',
      {
        surface: 'auth',
        method: 'POST',
        path: '/auth/v1/login',
        params: undefined,
        permission: undefined,
        audit: 'user.signed_in',
        responses: { 200: Product },
      },
      /only Admin and Platform API routes/,
    ],
    [
      'a permission on a route outside the Admin API',
      {
        surface: 'storefront',
        path: '/storefront/v1/products/{productId}',
        params: z.object({ productId: z.string() }),
      },
      /only Admin API routes/,
    ],
  ])('rejects %s', (_, changes, message) => {
    expect(variant(changes)).toThrow(InvariantError);
    expect(variant(changes)).toThrow(message);
  });

  it.each<
    [string, { readonly [K in keyof RouteDefinition]?: RouteDefinition[K] | undefined }, RegExp]
  >([
    ['without the roles that may call it', { staff: undefined }, /staff roles/],
    ['that is read without a record', { audit: undefined }, /audit action/],
    ['that does not declare 401', { responses: { 200: Product, 403: Problem } }, /401 and 403/],
    ['that does not declare 403', { responses: { 200: Product, 401: Problem } }, /401 and 403/],
    [
      'of another surface',
      { surface: 'system', path: '/things' },
      /only Platform API routes name staff roles/,
    ],
  ])('rejects a route of the Platform API %s (security §13)', (_, changes, message) => {
    const define = () =>
      defineRoute({
        operationId: 'getConsoleThing',
        surface: 'platform',
        method: 'GET',
        path: '/platform/v1/things',
        summary: 'Get a thing',
        tags: ['Things'],
        staff: ['admin'],
        audit: 'thing.viewed',
        responses: { 200: Product, 401: Problem, 403: Problem },
        ...(changes as Partial<RouteDefinition>),
      });

    expect(define).toThrow(InvariantError);
    expect(define).toThrow(message);
  });

  it('accepts a changing Admin API route that names its audit action', () => {
    const route = defineRoute({
      ...getProduct,
      operationId: 'deleteProduct',
      method: 'DELETE',
      audit: 'product.deleted',
      responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
    });

    expect(route.audit).toBe('product.deleted');
  });

  it('knows what a store out of service still answers (TEN-006)', () => {
    const change = { method: 'POST' } as const;

    expect(worksOutOfService({ method: 'GET' }, 'closed')).toBe(true);
    expect(worksOutOfService({ ...change, changesNothing: true }, 'closed')).toBe(true);
    expect(worksOutOfService(change, 'suspended')).toBe(false);
    expect(worksOutOfService({ ...change, worksWhile: 'suspended' }, 'suspended')).toBe(true);
    expect(worksOutOfService({ ...change, worksWhile: 'suspended' }, 'closed')).toBe(false);
    expect(worksOutOfService({ ...change, worksWhile: 'closed' }, 'suspended')).toBe(true);
    expect(variant({ worksWhile: 'closed' })).toThrow(/always works/);
  });

  it('rejects placeholders without any parameter schema', () => {
    expect(() =>
      defineRoute({
        operationId: 'getProduct',
        surface: 'admin',
        method: 'GET',
        path: getProduct.path,
        summary: getProduct.summary,
        responses: getProduct.responses,
      }),
    ).toThrow(/storeId/);
  });

  it('infers the input and the response types from the schemas', () => {
    const route = defineRoute({
      ...getProduct,
      method: 'PATCH',
      audit: 'product.updated',
      query: z.object({ expand: z.string().optional() }),
      body: z.object({ title: z.string().trim() }),
    });

    expect(route.method).toBe('PATCH');
    expectTypeOf<RouteInput<typeof route>['params']>().toEqualTypeOf<{
      storeId: string;
      productId: string;
    }>();
    expectTypeOf<RouteInput<typeof route>['query']>().toEqualTypeOf<{
      expand?: string | undefined;
    }>();
    expectTypeOf<RouteInput<typeof route>['body']>().toEqualTypeOf<{ title: string }>();
    expectTypeOf<RouteReplyBody<typeof route, 200>>().toEqualTypeOf<{
      id: string;
      title: string;
    }>();
    expectTypeOf<RouteResponseBody<typeof route, 404>>().toEqualTypeOf<{ code: string }>();
  });

  it('knows how each route finds its store (system architecture §7.2)', () => {
    const route = (surface: RouteDefinition['surface'], path: `/${string}`) => ({
      surface,
      path,
    });

    expect(storeScopeOf(getProduct)).toBe('store-path');
    expect(storeScopeOf(route('admin', '/admin/v1/stores/{storeId}'))).toBe('store-path');
    expect(storeScopeOf(route('admin', '/admin/v1/stores'))).toBeNull();
    expect(storeScopeOf(route('admin', '/admin/v1/storesx/{storeId}'))).toBeNull();
    expect(storeScopeOf(route('admin', '/admin/v1/organizations/{orgId}/stores'))).toBeNull();
    expect(storeScopeOf(route('storefront', '/storefront/v1/products'))).toBe('storefront');
    expect(storeScopeOf(route('auth', '/auth/v1/login'))).toBeNull();
    expect(storeScopeOf(route('system', '/healthz'))).toBeNull();
  });

  it('types a route without parameters, query or body as empty input', () => {
    const route = defineRoute({
      operationId: 'getHealth',
      surface: 'system',
      method: 'GET',
      path: '/healthz',
      summary: 'Liveness',
      responses: { 200: Product },
    });

    expect(route.successStatus).toBe(200);
    expectTypeOf<RouteInput<typeof route>['params']>().toEqualTypeOf<
      Readonly<Record<string, never>>
    >();
    expectTypeOf<RouteInput<typeof route>['body']>().toEqualTypeOf<undefined>();
  });
});

describe('a deprecated route (API design §9; NFR-MAIN-03)', () => {
  it('says since when and until when in its headers', () => {
    const deprecated = { since: '2027-01-15', sunset: '2028-01-15', replacedBy: 'listProducts' };

    expect(variant({ deprecated })).not.toThrow();
    expect(deprecationHeadersOf({ deprecated })).toEqual({
      deprecation: '@1799971200',
      sunset: 'Sat, 15 Jan 2028 00:00:00 GMT',
    });
    expect(deprecationHeadersOf({})).toEqual({});
  });

  it.each([
    ['is kept for less than a year', '2027-01-15', '2028-01-14'],
    ['names no day', '2027-02-30', '2028-03-01'],
    ['names a moment', '2027-01-15T00:00:00Z', '2028-01-15'],
  ])('is refused when it %s', (_, since, sunset) => {
    expect(variant({ deprecated: { since, sunset } })).toThrow(InvariantError);
  });
});

describe('a route for people only', () => {
  it('is a route of a store', () => {
    expect(variant({ personOnly: true })).not.toThrow();
    expect(
      variant({
        path: '/admin/v1/things',
        permission: 'account',
        params: undefined,
        personOnly: true,
      }),
    ).toThrow(/for people/);
  });
});

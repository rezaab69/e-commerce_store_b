// Route rules of API design §6.2 (idempotency keys, optimistic concurrency) and of the request
// pipeline (the statuses it answers on its own, request forgery, rate limits).
import { InvariantError } from '@sb/core';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';

import { etagOf, parseIfMatch } from './headers.ts';
import { buildOpenApiDocument } from './openapi.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { parseRouteInput } from './request.ts';
import {
  defineRoute,
  idempotencyOf,
  isForgeryProtected,
  isRateLimited,
  pipelineStatusesOf,
  requiresIfMatch,
  type RouteDefinition,
  type RouteInput,
} from './route.ts';

const Product = z.object({ id: z.string(), title: z.string(), version: z.int() });
const params = z.object({ storeId: z.string(), productId: z.string() });
const path = '/admin/v1/stores/{storeId}/products/{productId}';

const updateProduct = defineRoute({
  operationId: 'updateProduct',
  surface: 'admin',
  method: 'PATCH',
  path,
  summary: 'Update a product',
  permission: 'products:write',
  audit: 'product.updated',
  versioned: true,
  params,
  body: z.object({ title: z.string() }),
  responses: {
    200: Product,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(Product),
    422: Problem,
  },
});

const createRefund = defineRoute({
  operationId: 'createRefund',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/refunds',
  summary: 'Refund',
  permission: 'orders:refund',
  audit: 'refund.created',
  idempotency: 'required',
  params: z.object({ storeId: z.string() }),
  body: z.object({ amount: z.int() }),
  responses: { 201: z.object({ id: z.string() }), 401: Problem, 403: Problem, 404: Problem },
});

function variant(changes: Partial<RouteDefinition>): () => unknown {
  const definition: RouteDefinition = { ...updateProduct, ...changes };
  return () => defineRoute(definition);
}

describe('idempotency keys (API design §6.2)', () => {
  it('are optional on every POST of the Admin and Storefront APIs, and required where declared', () => {
    expect(idempotencyOf(createRefund)).toBe('required');
    expect(idempotencyOf({ surface: 'admin', method: 'POST' })).toBe('optional');
    expect(idempotencyOf({ surface: 'storefront', method: 'POST' })).toBe('optional');
    expect(idempotencyOf({ surface: 'admin', method: 'PATCH' })).toBeNull();
    // The Auth API's responses set cookies: they are never stored or replayed.
    expect(idempotencyOf({ surface: 'auth', method: 'POST' })).toBeNull();
  });

  it('cannot be required on a route that takes none', () => {
    expect(variant({ idempotency: 'required' })).toThrow(InvariantError);
    expect(variant({ idempotency: 'required' })).toThrow(/only POST routes/);
  });
});

describe('optimistic concurrency (API design §6.2)', () => {
  it('requires If-Match on changes to a versioned resource only', () => {
    expect(requiresIfMatch(updateProduct)).toBe(true);
    expect(requiresIfMatch({ versioned: true, method: 'GET' })).toBe(false);
    expect(requiresIfMatch({ versioned: true, method: 'DELETE' })).toBe(true);
    expect(requiresIfMatch({ method: 'PATCH' })).toBe(false);
  });

  it('refuses a versioned change without its 412, or one answering a body without a version', () => {
    const withoutConflict = Object.fromEntries(
      Object.entries(updateProduct.responses).filter(([status]) => status !== '412'),
    );
    expect(variant({ responses: withoutConflict })).toThrow(/declares 412/);
    expect(variant({ responses: { ...updateProduct.responses, 412: Problem } })).toThrow(
      /declares 412/,
    );
    expect(
      variant({ responses: { ...updateProduct.responses, 200: z.object({ id: z.string() }) } }),
    ).toThrow(/with its version/);
  });

  it('passes the version of If-Match to the handler', () => {
    const parsed = parseRouteInput(updateProduct, {
      params: { storeId: 's', productId: 'p' },
      query: {},
      body: { title: 'Linen' },
      ifMatch: '"7"',
    });

    expect(parsed.ok && parsed.value.expectedVersion).toBe(7);
    expectTypeOf<RouteInput<typeof updateProduct>['expectedVersion']>().toEqualTypeOf<number>();
    expectTypeOf<RouteInput<typeof createRefund>['expectedVersion']>().toEqualTypeOf<undefined>();
  });

  it('answers 428 without If-Match and 400 for one this API did not issue, before the body', () => {
    const raw = { params: { storeId: 's', productId: 'p' }, query: {}, body: {} };

    const missing = parseRouteInput(updateProduct, raw);
    const foreign = parseRouteInput(updateProduct, { ...raw, ifMatch: 'W/"7"' });

    expect(missing.ok ? null : missing.error.code).toBe('precondition_required');
    expect(foreign.ok ? null : foreign.error.code).toBe('bad_request');
  });

  it('writes versions as strong entity tags and reads only those', () => {
    expect(etagOf(12)).toBe('"12"');
    expect(parseIfMatch(' "12" ')).toEqual({ ok: true, value: 12 });
    for (const value of ['*', '"0"', '12', '"12", "13"', '"abc"', '"12345678901"']) {
      expect(parseIfMatch(value).ok).toBe(false);
    }
  });
});

describe('the request pipeline', () => {
  it('lists the problems it answers on its own for each kind of route', () => {
    expect(pipelineStatusesOf(updateProduct)).toEqual([400, 403, 404, 413, 415, 428, 429, 500]);
    expect(pipelineStatusesOf(createRefund)).toEqual([400, 403, 404, 409, 413, 415, 429, 500]);
    expect(
      pipelineStatusesOf({
        operationId: 'getHealth',
        surface: 'system',
        method: 'GET',
        path: '/healthz',
        summary: 'Liveness',
        responses: { 200: z.object({}) },
      }),
    ).toEqual([500]);
  });

  it('protects the changes of the Auth and Admin APIs against request forgery', () => {
    expect(isForgeryProtected({ surface: 'admin', method: 'DELETE' })).toBe(true);
    expect(isForgeryProtected({ surface: 'auth', method: 'POST' })).toBe(true);
    expect(isForgeryProtected({ surface: 'admin', method: 'GET' })).toBe(false);
    expect(isForgeryProtected({ surface: 'storefront', method: 'POST' })).toBe(false);
  });

  it('limits every surface but the system routes', () => {
    expect(isRateLimited({ surface: 'admin' })).toBe(true);
    expect(isRateLimited({ surface: 'auth' })).toBe(true);
    expect(isRateLimited({ surface: 'system' })).toBe(false);
  });

  it('documents the headers, the ETag and the pipeline problems in OpenAPI', () => {
    const document = buildOpenApiDocument('admin', [updateProduct, createRefund], { version: '1' });
    const paths = document.paths as Record<string, Record<string, Record<string, unknown>>>;
    const update = paths[path]?.patch as {
      parameters: { name: string; in: string; required: boolean }[];
      responses: Record<string, { headers?: object; content?: Record<string, unknown> }>;
    };
    const refund = paths['/admin/v1/stores/{storeId}/refunds']?.post as typeof update;

    expect(update.parameters.filter((p) => p.in === 'header')).toEqual([
      expect.objectContaining({ name: 'If-Match', required: true }),
    ]);
    expect(refund.parameters.filter((p) => p.in === 'header')).toEqual([
      expect.objectContaining({ name: 'Idempotency-Key', required: true }),
    ]);
    expect(update.responses['200']?.headers).toHaveProperty('ETag');
    expect(update.responses['412']?.headers).toHaveProperty('ETag');
    expect(Object.keys(update.responses['412']?.content ?? {})).toEqual([
      'application/problem+json',
    ]);
    expect(Object.keys(update.responses).toSorted()).toEqual([
      '200',
      '400',
      '401',
      '403',
      '404',
      '412',
      '413',
      '415',
      '422',
      '428',
      '429',
      '500',
      'default',
    ]);
    expect(Object.keys(refund.responses)).toContain('409');
  });
});

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { getCollection, previewCollectionRules } from './collections.ts';
import { checkResponse, findRouteContract } from './contract-check.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';

const Product = z.object({ id: z.string(), title: z.string(), version: z.int() });

const getProduct = defineRoute({
  operationId: 'getProduct',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/products/{productId}',
  summary: 'Get a product',
  permission: 'products:read',
  versioned: true,
  params: z.object({ storeId: z.string(), productId: z.string() }),
  responses: { 200: Product, 401: Problem, 403: Problem, 404: Problem },
});

const updateProduct = defineRoute({
  ...getProduct,
  operationId: 'updateProduct',
  method: 'PATCH',
  permission: 'products:write',
  audit: 'product.updated',
  body: z.object({ title: z.string() }),
  responses: { ...getProduct.responses, 412: versionConflictOf(Product) },
});

const deleteProduct = defineRoute({
  operationId: 'deleteProduct',
  surface: 'admin',
  method: 'DELETE',
  path: getProduct.path,
  summary: 'Delete a product',
  permission: 'products:delete',
  audit: 'product.deleted',
  params: getProduct.params,
  responses: { 204: null, 401: Problem, 403: Problem, 404: Problem },
});

const ROUTES = [getProduct, updateProduct, deleteProduct];

const product = { id: 'prod_1', title: 'Linen shirt', version: 3 };

function problem(status: number, code: string, extra: object = {}): object {
  return {
    type: `https://docs.example.com/errors/${code}`,
    title: 'Problem',
    status,
    code,
    detail: 'Something.',
    requestId: 'req_1',
    errors: [],
    meta: {},
    ...extra,
  };
}

const JSON_TYPE = 'application/json; charset=utf-8';
const PROBLEM_TYPE = 'application/problem+json; charset=utf-8';

describe('findRouteContract', () => {
  it('finds the route of a method and a concrete path', () => {
    expect(findRouteContract(ROUTES, 'get', '/admin/v1/stores/store_1/products/prod_1')).toBe(
      getProduct,
    );
    expect(findRouteContract(ROUTES, 'DELETE', '/admin/v1/stores/s/products/p')).toBe(
      deleteProduct,
    );
    expect(findRouteContract(ROUTES, 'GET', '/admin/v1/stores/s/products')).toBeUndefined();
    expect(findRouteContract(ROUTES, 'GET', '/admin/v1/stores/s/products/p/x')).toBeUndefined();
  });

  it('prefers a static segment to a parameter, as the server’s router does', () => {
    const routes = [getCollection, previewCollectionRules];
    expect(findRouteContract(routes, 'GET', '/admin/v1/stores/s/collections/rule-matches')).toBe(
      previewCollectionRules,
    );
    expect(findRouteContract(routes, 'GET', '/admin/v1/stores/s/collections/col_1')).toBe(
      getCollection,
    );
  });
});

describe('checkResponse', () => {
  it('accepts a declared response that matches its schema, with the ETag of its version', () => {
    expect(
      checkResponse(getProduct, {
        status: 200,
        contentType: JSON_TYPE,
        etag: '"3"',
        body: product,
      }),
    ).toEqual([]);
    expect(
      checkResponse(deleteProduct, { status: 204, contentType: null, body: undefined }),
    ).toEqual([]);
  });

  it('reports a body that differs from its schema, or carries undeclared fields', () => {
    const missing = checkResponse(getProduct, {
      status: 200,
      contentType: JSON_TYPE,
      etag: '"3"',
      body: { id: 'prod_1', version: 3 },
    });
    const leaked = checkResponse(getProduct, {
      status: 200,
      contentType: JSON_TYPE,
      etag: '"3"',
      body: { ...product, costPrice: 4 },
    });

    expect(missing).toEqual(['getProduct 200: the body does not match the contract at title']);
    expect(leaked).toEqual([
      'getProduct 200: the body has fields or values the contract does not declare',
    ]);
  });

  it('reports a missing or wrong ETag on a versioned resource', () => {
    expect(
      checkResponse(getProduct, { status: 200, contentType: JSON_TYPE, body: product }),
    ).toEqual(['getProduct 200: the ETag must be "3", not (none)']);
    expect(
      checkResponse(updateProduct, {
        status: 412,
        contentType: PROBLEM_TYPE,
        etag: '"2"',
        body: problem(412, 'version_conflict', { current: product }),
      }),
    ).toEqual(['updateProduct 412: the ETag must be "3", not "2"']);
  });

  it('accepts the problems of the request pipeline on any route that can meet them', () => {
    for (const [status, code] of [
      [429, 'rate_limited'],
      [500, 'internal_error'],
      [403, 'forbidden'],
      [428, 'precondition_required'],
    ] as const) {
      expect(
        checkResponse(updateProduct, {
          status,
          contentType: PROBLEM_TYPE,
          body: problem(status, code),
        }),
      ).toEqual([]);
    }
  });

  it('reports a status the route does not declare and the pipeline does not answer', () => {
    expect(
      checkResponse(getProduct, {
        status: 409,
        contentType: PROBLEM_TYPE,
        body: problem(409, 'conflict'),
      }),
    ).toEqual(['getProduct 409: the contract declares no 409 response']);
  });

  it('reports a problem with the wrong type, body or status', () => {
    expect(
      checkResponse(getProduct, { status: 404, contentType: JSON_TYPE, body: problem(404, 'x') }),
    ).toEqual([
      'getProduct 404: unexpected content type application/json; charset=utf-8',
      'getProduct 404: the body does not match the contract at code',
    ]);
    expect(
      checkResponse(getProduct, { status: 500, contentType: PROBLEM_TYPE, body: { error: 'x' } }),
    ).toEqual(['getProduct 500: the body is not problem details']);
    expect(checkResponse(getProduct, { status: 429, contentType: JSON_TYPE, body: {} })).toEqual([
      'getProduct 429: a problem must be application/problem+json',
    ]);
    expect(
      checkResponse(getProduct, {
        status: 404,
        contentType: PROBLEM_TYPE,
        body: problem(400, 'not_found'),
      }),
    ).toEqual(["getProduct 404: the problem's status differs"]);
  });

  it('reports a body on a response that has none', () => {
    expect(checkResponse(deleteProduct, { status: 204, contentType: JSON_TYPE, body: {} })).toEqual(
      ['deleteProduct 204: the response must have no body'],
    );
  });
});

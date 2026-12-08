import { defineRoute } from '@sb/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { findRouteBindingProblems } from './route-check.ts';

const getProduct = defineRoute({
  operationId: 'getProduct',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/products/{productId}',
  summary: 'Get a product',
  permission: 'store:read',
  params: z.object({ storeId: z.string(), productId: z.string() }),
  responses: {
    200: z.object({ id: z.string() }),
    401: z.unknown(),
    403: z.unknown(),
    404: z.unknown(),
  },
});

const deleteProduct = defineRoute({
  operationId: 'deleteProduct',
  surface: 'admin',
  method: 'DELETE',
  path: '/admin/v1/stores/{storeId}/products/{productId}',
  summary: 'Delete a product',
  permission: 'store:manage',
  audit: 'product.changed',
  params: z.object({ storeId: z.string(), productId: z.string() }),
  responses: { 204: null, 401: z.unknown(), 403: z.unknown(), 404: z.unknown() },
});

const productUrl = '/admin/v1/stores/:storeId/products/:productId';

describe('findRouteBindingProblems', () => {
  it('finds nothing when each contract has one handler and each route a contract', () => {
    expect(
      findRouteBindingProblems(
        [getProduct, deleteProduct],
        [
          { contract: getProduct, handler: 'Products.get' },
          { contract: deleteProduct, handler: 'Products.delete' },
        ],
        [
          { method: 'GET', url: productUrl },
          { method: 'HEAD', url: productUrl },
          { method: 'DELETE', url: productUrl },
        ],
      ),
    ).toEqual([]);
  });

  it('reports a contract without a handler', () => {
    expect(
      findRouteBindingProblems(
        [getProduct, deleteProduct],
        [{ contract: getProduct, handler: 'Products.get' }],
        [{ method: 'GET', url: productUrl }],
      ),
    ).toEqual([
      `deleteProduct (DELETE /admin/v1/stores/{storeId}/products/{productId}) has no handler`,
    ]);
  });

  it('reports a contract with two handlers', () => {
    expect(
      findRouteBindingProblems(
        [getProduct],
        [
          { contract: getProduct, handler: 'Products.get' },
          { contract: getProduct, handler: 'Catalog.get' },
        ],
        [],
      ),
    ).toEqual(['getProduct has 2 handlers: Products.get, Catalog.get']);
  });

  it('reports a route registered without a contract', () => {
    expect(
      findRouteBindingProblems(
        [getProduct],
        [{ contract: getProduct, handler: 'Products.get' }],
        [
          { method: 'GET', url: productUrl },
          { method: 'POST', url: '/admin/v1/shortcut' },
        ],
      ),
    ).toEqual(['POST /admin/v1/shortcut is not bound to a contract']);
  });

  it('reports a handler bound to a contract that is not registered', () => {
    expect(
      findRouteBindingProblems(
        [getProduct],
        [
          { contract: getProduct, handler: 'Products.get' },
          { contract: deleteProduct, handler: 'Products.delete' },
        ],
        [
          { method: 'GET', url: productUrl },
          { method: 'DELETE', url: productUrl },
        ],
      ),
    ).toEqual(['Products.delete is bound to deleteProduct, which is not in ROUTE_CONTRACTS']);
  });
});

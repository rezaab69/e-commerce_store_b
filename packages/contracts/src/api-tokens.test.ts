import { describe, expect, it } from 'vitest';

import { API_TOKEN_PATTERN, createApiToken, CreateApiTokenRequest } from './api-tokens.ts';
import { API_TOKEN_PERMISSIONS, isApiTokenPermission, PERMISSIONS } from './permissions.ts';
import { acceptsApiToken, type RouteContract, storeScopeOf } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';

const accepted = ROUTE_CONTRACTS.filter(acceptsApiToken);
const named = (operationId: string): RouteContract => {
  const route = ROUTE_CONTRACTS.find((candidate) => candidate.operationId === operationId);
  if (route === undefined) throw new Error(`no route ${operationId}`);
  return route;
};

describe('what an API token may do (ADR-026)', () => {
  it('leaves out what would let a token take the store over', () => {
    const personOnly = PERMISSIONS.filter((permission) => !isApiTokenPermission(permission));

    expect(personOnly).toEqual([
      'store:manage',
      'store:transfer',
      'store:close',
      'staff:manage',
      'billing:manage',
      'customers:erase',
      'domains:manage',
      'payments:manage',
      'apps:manage',
    ]);
    expect(isApiTokenPermission('account')).toBe(false);
    expect(isApiTokenPermission('products:nothing')).toBe(false);
  });

  it('opens only routes of a store, never those that ask who is there', () => {
    expect(accepted.length).toBeGreaterThan(100);
    for (const route of accepted) {
      expect(storeScopeOf(route), route.operationId).toBe('store-path');
      expect(route.stepUp, route.operationId).toBeUndefined();
      expect(route.permission, route.operationId).toBeOneOf([...API_TOKEN_PERMISSIONS]);
    }
  });

  it.each([
    'createApiToken',
    'revokeApiToken',
    'updateMember',
    'createPaymentProvider',
    'makeDomainPrimary',
    'eraseCustomer',
    'launchStore',
    'getMe',
    'updateNotificationPreferences',
    'createThemePreviewSession',
  ])('refuses one at %s', (operationId) => {
    expect(acceptsApiToken(named(operationId))).toBe(false);
  });

  it.each(['listProducts', 'updateProduct', 'fulfillOrder', 'createBulkJob', 'listAuditLog'])(
    'lets one in at %s',
    (operationId) => {
      expect(acceptsApiToken(named(operationId))).toBe(true);
    },
  );
});

describe('CreateApiTokenRequest', () => {
  it('takes a name, permissions and an end, which is optional', () => {
    expect(
      CreateApiTokenRequest.parse({ name: ' Stock sync ', permissions: ['inventory:write'] }),
    ).toEqual({ name: 'Stock sync', permissions: ['inventory:write'], expiresInDays: null });
  });

  it.each([
    [{ name: '', permissions: ['products:read'] }],
    [{ name: 'x', permissions: [] }],
    [{ name: 'x', permissions: ['staff:manage'] }],
    [{ name: 'x', permissions: ['products:read'], expiresInDays: 0 }],
    [{ name: 'x', permissions: ['products:read'], expiresInDays: 366 }],
    [{ name: 'x', permissions: ['products:read'], secret: 'mine' }],
  ])('refuses %j', (body) => {
    expect(CreateApiTokenRequest.safeParse(body).success).toBe(false);
  });

  it('is never stored for a replay, as its answer holds the secret', () => {
    expect(createApiToken.idempotency).toBe('never');
    expect(createApiToken.stepUp).toBe(true);
  });
});

describe('API_TOKEN_PATTERN', () => {
  it('knows a token by its prefix and length', () => {
    expect(API_TOKEN_PATTERN.test(`sbt_${'a'.repeat(43)}`)).toBe(true);
    expect(API_TOKEN_PATTERN.test(`sbt_${'a'.repeat(42)}`)).toBe(false);
    expect(API_TOKEN_PATTERN.test(`pk_${'a'.repeat(43)}`)).toBe(false);
  });
});

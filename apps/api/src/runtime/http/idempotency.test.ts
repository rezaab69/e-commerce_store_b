import {
  addCartLine,
  claimCart,
  createCart,
  createOwnAddress,
  createStore,
  defineRoute,
  idempotencyOf,
  Problem,
  updateStore,
  verifyCustomerCode,
} from '@sb/contracts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  canonicalJson,
  decideOnRecord,
  idempotencyKeyOf,
  idempotencyScopeOf,
  requestHashOf,
} from './idempotency.ts';

const refund = defineRoute({
  operationId: 'createRefund',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/refunds',
  summary: 'Refund',
  permission: 'orders:refund',
  audit: 'refund.created',
  idempotency: 'required',
  params: z.object({ storeId: z.string() }),
  responses: { 201: z.object({ id: z.string() }), 401: Problem, 403: Problem, 404: Problem },
});

describe('decideOnRecord (API design §6.2)', () => {
  const completed = {
    requestHash: 'h1',
    status: 'completed' as const,
    responseStatus: 201,
    responseBody: { id: 'store_1' },
  };

  it('replays the stored response to the same request', () => {
    expect(decideOnRecord(completed, 'h1')).toEqual({
      kind: 'replay',
      response: { status: 201, body: { id: 'store_1' } },
    });
  });

  it('refuses the key with another payload', () => {
    const decision = decideOnRecord(completed, 'h2');

    expect(decision.kind === 'refuse' && decision.error.code).toBe('idempotency_conflict');
  });

  it('refuses a retry while the first request is still running', () => {
    const decision = decideOnRecord(
      { requestHash: 'h1', status: 'in_progress', responseStatus: null, responseBody: null },
      'h1',
    );

    expect(decision.kind === 'refuse' && decision.error.code).toBe('conflict');
  });
});

describe('idempotencyKeyOf', () => {
  it('reads the key of a POST route of the Admin API', () => {
    expect(idempotencyKeyOf(createStore, '0193a9c4-1a2b-7c3d')).toEqual({
      ok: true,
      value: '0193a9c4-1a2b-7c3d',
    });
    expect(idempotencyKeyOf(createStore, undefined)).toEqual({ ok: true, value: null });
  });

  it('ignores the header on a route that takes no key', () => {
    expect(idempotencyKeyOf(updateStore, 'anything')).toEqual({ ok: true, value: null });
  });

  it('refuses a malformed key, and a missing one where it is required', () => {
    for (const header of ['', 'with space', 'é', 'x'.repeat(256), ['a', 'b']]) {
      const result = idempotencyKeyOf(createStore, header);
      expect(result.ok ? null : result.error.code).toBe('bad_request');
    }
    const missing = idempotencyKeyOf(refund, undefined);
    expect(missing.ok ? null : missing.error.message).toMatch(/needs an Idempotency-Key/);
  });
});

describe('request fingerprints', () => {
  it('do not depend on the order of object keys', () => {
    expect(canonicalJson({ b: [1, { d: 2, c: null }], a: 'x', skipped: undefined })).toBe(
      '{"a":"x","b":[1,{"c":null,"d":2}]}',
    );
    expect(
      requestHashOf(createStore, {
        params: { orgId: 'o' },
        query: {},
        body: { name: 'A', handle: 'a' },
      }),
    ).toBe(
      requestHashOf(createStore, {
        params: { orgId: 'o' },
        query: {},
        body: { handle: 'a', name: 'A' },
      }),
    );
  });

  it('differ with the body, the parameters or the route', () => {
    const base = { params: { orgId: 'o' }, query: {}, body: { name: 'A' } };
    const hash = requestHashOf(createStore, base);

    expect(requestHashOf(createStore, { ...base, body: { name: 'B' } })).not.toBe(hash);
    expect(requestHashOf(createStore, { ...base, params: { orgId: 'p' } })).not.toBe(hash);
    expect(requestHashOf(refund, base)).not.toBe(hash);
  });
});

describe('idempotencyScopeOf', () => {
  it('keeps the keys of each route, store and caller apart', () => {
    const user = idempotencyScopeOf(refund, { storeId: 's1', userId: 'u1' });

    expect(user).toBe('admin:createRefund:s1:user:u1');
    expect(idempotencyScopeOf(refund, { storeId: 's2', userId: 'u1' })).not.toBe(user);
    expect(idempotencyScopeOf(createStore, { storeId: 's1', userId: 'u1' })).not.toBe(user);
  });

  it('uses a digest of the session where no user is known yet, and nothing without either', () => {
    const scope = idempotencyScopeOf(createStore, { sessionToken: 'secret-token' });

    expect(scope).toMatch(/^admin:createStore:-:session:[0-9a-f]{64}$/);
    expect(scope).not.toContain('secret-token');
    expect(idempotencyScopeOf(createStore, {})).toBeNull();
  });

  it('uses a digest of the cart’s token on a route of a cart, and keeps none for a new cart', () => {
    const scope = idempotencyScopeOf(addCartLine, { storeId: 's1', shopperToken: 'secret-token' });

    expect(scope).toMatch(/^storefront:addCartLine:s1:cart:[0-9a-f]{64}$/);
    expect(idempotencyScopeOf(addCartLine, { storeId: 's1' })).toBeNull();
    expect(
      idempotencyScopeOf(createCart, { storeId: 's1', shopperToken: 'secret-token' }),
    ).toBeNull();
  });

  it('uses a digest of the session’s token on a route of a signed-in shopper', () => {
    const scope = idempotencyScopeOf(createOwnAddress, { storeId: 's1', shopperToken: 'secret' });

    expect(scope).toMatch(/^storefront:createOwnAddress:s1:customer:[0-9a-f]{64}$/);
    expect(idempotencyScopeOf(createOwnAddress, { storeId: 's1' })).toBeNull();
    // Their answers hold a secret, which is never stored.
    expect(idempotencyOf(claimCart)).toBeNull();
    expect(idempotencyOf(verifyCustomerCode)).toBeNull();
  });
});

import {
  createProduct,
  getStore,
  listApiTokens,
  listProducts,
  type RouteContract,
  SESSION_COOKIE,
} from '@sb/contracts';
import { appError, err, notFoundError, ok, type Uuid } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import type { TenancyUseCases } from '../application/use-cases.ts';
import type { StoreStatus } from '../domain/lifecycle.ts';
import { TenancyStoreAccess } from './store-access.ts';

const STORE = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;
const TOKEN = '0190f8a4-3b2c-7d6e-8f00-00000000000b' as Uuid;
const SECRET = `sbt_${'x'.repeat(43)}`;

/** A store in `status` with one API token. Sessions are never asked for: a token is enough. */
function accessTo(status: StoreStatus = 'active') {
  const visitor = vi.fn(() => Promise.resolve(err(appError('unauthenticated', 'Sign in.'))));
  // Verified boundary: a request with a token uses nothing else of the use cases.
  const useCases = {
    getStore: {
      execute: (id: Uuid) =>
        Promise.resolve(id === STORE ? ok({ id, status }) : err(notFoundError('Store'))),
    },
  } as unknown as TenancyUseCases;
  const access = new TenancyStoreAccess(
    useCases,
    { visitor },
    {
      admit: (storeId, token) =>
        Promise.resolve(
          storeId === STORE && token === SECRET
            ? ok({ tokenId: TOKEN, permissions: new Set(['products:read'] as const) })
            : err(appError('unauthenticated', 'Unknown token.')),
        ),
    },
  );
  const ask = async (route: RouteContract, headers: Record<string, string> = {}) => {
    const answer = await access.resolve(
      { headers: { authorization: `Bearer ${SECRET}`, ...headers } },
      STORE,
      route,
    );
    return answer.ok ? answer.value.actor : answer.error.code;
  };
  return { ask, visitor };
}

describe('a request with an API token (ADR-026)', () => {
  it('is let in by the token alone, with its permissions', async () => {
    const { ask, visitor } = accessTo();
    expect(await ask(listProducts)).toEqual({
      kind: 'app',
      tokenId: TOKEN,
      permissions: new Set(['products:read']),
    });
    expect(visitor).not.toHaveBeenCalled();
  });

  it('is refused with an unknown token, and with a session beside it', async () => {
    const { ask } = accessTo();
    expect(await ask(listProducts, { authorization: 'Bearer sbt_other' })).toBe('unauthenticated');
    const cookie = `${SESSION_COOKIE}=${'s'.repeat(43)}`;
    expect(await ask(listProducts, { cookie })).toBe('unauthenticated');
  });

  it('opens nothing that is for people', async () => {
    expect(await accessTo().ask(listApiTokens)).toBe('forbidden');
  });

  it('reads a store out of service, and changes nothing there', async () => {
    const { ask } = accessTo('suspended');
    expect(await ask(getStore)).toMatchObject({ kind: 'app' });
    expect(await ask(createProduct)).toBe('store_out_of_service');
  });
});

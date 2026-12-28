import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { appsTestbed, managerWith, STORE } from '../test-support/testbed.ts';
import { ApiTokens } from './api-tokens.ts';
import { ApiTokenAccess } from './token-access.ts';

const OTHER_STORE = '0193a9c4-1a2b-7c3d-8e4f-0000000000ee' as Uuid;

async function start() {
  const bed = appsTestbed();
  const asked: Uuid[] = [];
  const access = new ApiTokenAccess({
    clock: bed.clock,
    hash: bed.hash,
    assertIncluded: bed.deps.assertIncluded,
    find: (storeId, hash) => {
      asked.push(storeId);
      return storeId === STORE ? bed.tokens.working(hash, bed.clock.now()) : Promise.resolve(null);
    },
  });
  const tokens = new ApiTokens(bed.deps, new Map());
  const made = await tokens.create(STORE, managerWith('products:read'), {
    name: 'Stock sync',
    permissions: ['products:read'],
    expiresInDays: null,
  });
  if (!made.ok) throw new Error('No token');
  return { ...bed, access, asked, tokens, ...made.value };
}

describe('ApiTokenAccess (ADR-026)', () => {
  it('lets a token into its store with what it was given', async () => {
    const { access, secret, token } = await start();

    expect(await access.admit(STORE, secret)).toEqual({
      ok: true,
      value: { tokenId: token.id, permissions: new Set(['products:read']) },
    });
  });

  it('refuses a token on the path of another store, and one it cannot be, without asking', async () => {
    const { access, secret, asked } = await start();

    expect(await access.admit(OTHER_STORE, secret)).toMatchObject({
      ok: false,
      error: { code: 'unauthenticated' },
    });
    for (const made of ['', 'sbt_short', `${secret}x`, secret.replace('sbt_', 'pk_')]) {
      expect(await access.admit(STORE, made)).toMatchObject({
        ok: false,
        error: { code: 'unauthenticated' },
      });
    }
    expect(asked).toEqual([OTHER_STORE]);
  });

  it('refuses a revoked token at once, though it knows it', async () => {
    const { access, secret, token, tokens } = await start();
    await access.admit(STORE, secret);
    await tokens.revoke(token.id);

    expect((await access.admit(STORE, secret)).ok).toBe(false);
  });

  it('says that the plan ended, not that the token is wrong', async () => {
    const { access, secret, plan } = await start();
    plan.included = false;

    expect(await access.admit(STORE, secret)).toMatchObject({
      ok: false,
      error: { code: 'plan_limit_exceeded' },
    });
    expect(access.known(STORE, secret)).toBeNull();
  });

  it('knows for a while the tokens it let in, each in its own store only', async () => {
    const { access, secret, token, clock } = await start();
    expect(access.known(STORE, secret)).toBeNull();
    await access.admit(STORE, secret);

    expect(access.known(STORE, secret)).toBe(token.id);
    expect(access.known(OTHER_STORE, secret)).toBeNull();
    expect(access.known(STORE, 'nonsense')).toBeNull();
    clock.advance(5 * 60 * 1_000);
    expect(access.known(STORE, secret)).toBeNull();
  });
});

import { API_TOKEN_PATTERN, API_TOKENS_MAX } from '@sb/contracts';
import type { Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { appsTestbed, managerWith, OWNER, STORE } from '../test-support/testbed.ts';
import { ApiTokenNames, ApiTokens } from './api-tokens.ts';

const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
const UNKNOWN = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;

function valueOf<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new Error(`Expected a value: ${JSON.stringify(result.error)}`);
  return result.value;
}

function start() {
  const bed = appsTestbed();
  const deprecated = { since: '2026-12-01', sunset: '2027-12-01', replacedBy: 'listItems' };
  const service = new ApiTokens(bed.deps, new Map([['listThings', deprecated]]));
  const manager = managerWith('products:read', 'products:write', 'orders:read');
  const create = async (change: Partial<{ name: string; expiresInDays: number | null }> = {}) =>
    valueOf(
      await service.create(STORE, manager, {
        name: 'Stock sync',
        permissions: ['products:write', 'products:read', 'products:read'],
        expiresInDays: null,
        ...change,
      }),
    );
  const works = async (secret: string) =>
    (await bed.tokens.working(bed.hash(secret), bed.clock.now())) !== null;
  return { ...bed, service, manager, create, works };
}

describe('creating an API token (API-004)', () => {
  it('tells the secret once and keeps its hash and its end', async () => {
    const { create, tokens, hash } = start();
    const { token, secret } = await create({ expiresInDays: 30 });

    expect(secret).toMatch(API_TOKEN_PATTERN);
    expect(token).toMatchObject({
      name: 'Stock sync',
      permissions: ['products:read', 'products:write'],
      tokenHash: hash(secret),
      hint: secret.slice(-4),
      createdBy: OWNER,
      lastUsedAt: null,
      expiresAt: new Date('2027-01-27T10:00:00.000Z'),
    });
    expect([...tokens.records.values()]).toEqual([token]);
  });

  it('gives nothing its maker may not do', async () => {
    const { service, tokens } = start();
    const made = await service.create(STORE, managerWith('products:read'), {
      name: 'Too much',
      permissions: ['products:read', 'orders:read'],
      expiresInDays: null,
    });

    expect(made).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { permission: 'orders:read' } },
    });
    expect(tokens.records.size).toBe(0);
  });

  it('needs a plan with API access', async () => {
    const { service, manager, plan } = start();
    plan.included = false;
    const made = await service.create(STORE, manager, {
      name: 'Stock sync',
      permissions: ['products:read'],
      expiresInDays: null,
    });

    expect(made).toMatchObject({ ok: false, error: { code: 'plan_limit_exceeded' } });
  });

  it('stops at the most a store may have, and counts no revoked one', async () => {
    const { service, manager, create } = start();
    const first = await create();
    for (let made = 1; made < API_TOKENS_MAX; made += 1) await create();
    const request = {
      name: 'One more',
      permissions: ['products:read' as const],
      expiresInDays: null,
    };

    expect(await service.create(STORE, manager, request)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    valueOf(await service.revoke(first.token.id));
    expect((await service.create(STORE, manager, request)).ok).toBe(true);
  });
});

describe('changing an API token', () => {
  it('renames it and leaves what it may do, whoever renames it', async () => {
    const { service, create } = start();
    const { token } = await create();
    const renamed = valueOf(await service.update(token.id, managerWith(), { name: 'Warehouse' }));

    expect(renamed).toMatchObject({ name: 'Warehouse', permissions: token.permissions });
  });

  it('takes permissions away freely, and adds only what the changer may do', async () => {
    const { service, create } = start();
    const { token } = await create();
    const reader = managerWith('orders:read');

    const less = valueOf(
      await service.update(token.id, reader, { permissions: ['products:read'] }),
    );
    expect(less.permissions).toEqual(['products:read']);
    expect(
      await service.update(token.id, reader, { permissions: ['products:read', 'products:write'] }),
    ).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { permission: 'products:write' } },
    });
    const more = await service.update(token.id, reader, {
      permissions: ['products:read', 'orders:read'],
    });
    expect(valueOf(more).permissions).toEqual(['products:read', 'orders:read']);
  });

  it('answers not_found for a token that is not there, or no more', async () => {
    const { service, manager, create } = start();
    const { token } = await create();
    valueOf(await service.revoke(token.id));

    for (const id of [UNKNOWN, token.id]) {
      for (const answer of [
        await service.update(id, manager, { name: 'x' }),
        await service.rotate(id, manager, 24),
        await service.revoke(id),
        await service.usage(id, 30),
      ]) {
        expect(answer).toMatchObject({ ok: false, error: { code: 'not_found' } });
      }
    }
  });
});

describe('rotating an API token', () => {
  it('lets the old secret work through the overlap, and the new one after it', async () => {
    const { service, manager, create, works, clock } = start();
    const old = await create();
    const rotated = valueOf(await service.rotate(old.token.id, manager, 24));

    expect(rotated.token.id).toBe(old.token.id);
    expect(rotated.secret).not.toBe(old.secret);
    expect(rotated.token.hint).toBe(rotated.secret.slice(-4));
    clock.advance(24 * HOUR - 1);
    expect([await works(old.secret), await works(rotated.secret)]).toEqual([true, true]);
    clock.advance(1);
    expect([await works(old.secret), await works(rotated.secret)]).toEqual([false, true]);
  });

  it('ends the old secret at once without an overlap', async () => {
    const { service, manager, create, works } = start();
    const old = await create();
    const rotated = valueOf(await service.rotate(old.token.id, manager, 0));

    expect([await works(old.secret), await works(rotated.secret)]).toEqual([false, true]);
  });

  it('never makes a token live longer than it was made for', async () => {
    const { service, manager, create, works, clock } = start();
    const old = await create({ expiresInDays: 1 });
    const rotated = valueOf(await service.rotate(old.token.id, manager, 48));
    clock.advance(DAY);

    expect([await works(old.secret), await works(rotated.secret)]).toEqual([false, false]);
    expect(await service.rotate(old.token.id, manager, 24)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('tells the secret only to who may do what the token may', async () => {
    const { service, create } = start();
    const { token } = await create();

    expect(await service.rotate(token.id, managerWith('products:read'), 24)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
  });
});

describe('what a token called (P8.1.3, P8.1.4)', () => {
  it('adds up by day, with the empty days, and by operation, with what will go', async () => {
    const { service, create, tokens } = start();
    const { token } = await create();
    const counts = { requests: 1, refused: 0, rateLimited: 0, failed: 0 };
    const row = { apiTokenId: token.id, operationId: 'listThings', day: '2026-12-28', ...counts };
    await tokens.addUsage([
      { ...row, day: '2026-12-25', requests: 100 },
      { ...row, requests: 4, refused: 1 },
      { ...row, day: '2026-12-26', requests: 2, failed: 1 },
      { ...row, operationId: 'getStore', requests: 9, rateLimited: 3 },
    ]);

    expect(valueOf(await service.usage(token.id, 3))).toEqual({
      from: '2026-12-26',
      to: '2026-12-28',
      days: [
        { day: '2026-12-26', requests: 2, refused: 0, rateLimited: 0, failed: 1 },
        { day: '2026-12-27', requests: 0, refused: 0, rateLimited: 0, failed: 0 },
        { day: '2026-12-28', requests: 13, refused: 1, rateLimited: 3, failed: 0 },
      ],
      operations: [
        {
          operationId: 'getStore',
          requests: 9,
          refused: 0,
          rateLimited: 3,
          failed: 0,
          lastUsedOn: '2026-12-28',
          deprecated: null,
        },
        {
          operationId: 'listThings',
          requests: 6,
          refused: 1,
          rateLimited: 0,
          failed: 1,
          lastUsedOn: '2026-12-28',
          deprecated: { since: '2026-12-01', sunset: '2027-12-01', replacedBy: 'listItems' },
        },
      ],
    });
  });
});

describe('ApiTokenNames', () => {
  it('names a token after it was revoked, and asks nothing about nobody', async () => {
    const { service, create, tokens } = start();
    const { token } = await create();
    valueOf(await service.revoke(token.id));
    const names = new ApiTokenNames((ids) => tokens.names(ids));

    expect(await names.byIds([token.id, UNKNOWN])).toEqual(new Map([[token.id, 'Stock sync']]));
    const nobody = new ApiTokenNames(() => {
      throw new Error('Nothing to ask');
    });
    expect((await nobody.byIds([])).size).toBe(0);
  });
});

// The routes of API tokens over memory: what they answer, against the contracts. The same routes
// over HTTP and PostgreSQL are in api-tokens.int.test.ts.
import {
  createApiToken,
  getApiTokenUsage,
  listApiTokens,
  listOrders,
  listPublicPlans,
  rotateApiToken,
  updateApiToken,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { ApiTokens } from '../application/api-tokens.ts';
import { appsTestbed, managerWith, OWNER, STORE } from '../test-support/testbed.ts';
import { ApiTokensController } from './api-tokens.controller.ts';
import { TokenClients } from './token-clients.ts';

const input = (parts: object) => parts as never;
const refusal = (code: string) => ({ error: { code } });
const caller = {
  storeId: STORE,
  actor: { kind: 'user', ...managerWith('products:read', 'products:write') },
} as never;
const HOUR = 60 * 60 * 1_000;

function setup(people = new Map([[OWNER, { name: 'Ada' }]])) {
  const bed = appsTestbed();
  const deprecated = { since: '2026-12-01', sunset: '2027-12-01' };
  const tokens = new ApiTokens(bed.deps, new Map([['listProducts', deprecated]]));
  const accounts = { byIds: () => Promise.resolve(people) };
  const controller = new ApiTokensController(tokens, accounts as never, bed.clock);
  const create = () =>
    controller.create(
      caller,
      input({ body: { name: 'Sync', permissions: ['products:read'], expiresInDays: null } }),
    );
  return { bed, controller, create };
}

describe('the routes of API tokens (ADR-026)', () => {
  it('answer the secret when a token is made and rotated, and never again', async () => {
    const { bed, controller, create } = setup();
    const made = await create();
    expect(createApiToken.responses[201].parse(made)).toEqual(made);
    expect(made.token.createdBy).toMatchObject({ name: 'Ada' });

    const params = { apiTokenId: made.token.id };
    const rotated = await controller.rotate(caller, input({ params, body: { overlapHours: 2 } }));
    expect(rotateApiToken.responses[200].parse(rotated)).toEqual(rotated);
    expect(rotated.secret).not.toBe(made.secret);
    expect(rotated.token.previousSecretExpiresAt).toBe('2026-12-28T12:00:00.000Z');

    bed.clock.advance(3 * HOUR);
    const listed = await controller.list();
    expect(listApiTokens.responses[200].parse(listed)).toEqual(listed);
    expect(listed.data).toMatchObject([{ name: 'Sync', previousSecretExpiresAt: null }]);
    expect(JSON.stringify(listed)).not.toContain(rotated.secret);
  });

  it('change and revoke a token, and know no other', async () => {
    const { controller, create } = setup(new Map());
    const { token } = await create();
    expect(token.createdBy).toBeNull();
    const params = { apiTokenId: token.id };
    const changed = await controller.update(caller, input({ params, body: { name: 'Stock' } }));
    expect(updateApiToken.responses[200].parse(changed)).toEqual(changed);
    expect(changed.name).toBe('Stock');

    await controller.revoke(input({ params }));
    expect((await controller.list()).data).toEqual([]);
    await expect(controller.revoke(input({ params }))).rejects.toMatchObject(refusal('not_found'));
    await expect(
      controller.revoke(input({ params: { apiTokenId: 'tok_none' } })),
    ).rejects.toMatchObject(refusal('not_found'));
  });

  it('tell what a token called, and which of that will go', async () => {
    const { bed, controller, create } = setup();
    const { token } = await create();
    const [id] = bed.tokens.records.keys();
    if (id === undefined) throw new Error('No token was kept');
    const row = { apiTokenId: id, day: '2026-12-28' };
    const counts = { requests: 3, refused: 1, rateLimited: 0, failed: 0 };
    await bed.tokens.addUsage([
      { ...row, ...counts, operationId: 'listProducts' },
      { ...row, ...counts, operationId: 'getStore' },
    ]);
    const usage = await controller.usage(
      input({ params: { apiTokenId: token.id }, query: { days: 30 } }),
    );
    expect(getApiTokenUsage.responses[200].parse(usage)).toEqual(usage);
    const marks = new Map(usage.operations.map((each) => [each.operationId, each.deprecated]));
    expect(marks.get('getStore')).toBeNull();
    expect(marks.get('listProducts')).toEqual({
      since: '2026-12-01',
      sunset: '2027-12-01',
      replacedBy: null,
    });
  });
});

describe('the programs behind requests', () => {
  it('are known by a token that was admitted, and counted on the routes of a store', () => {
    const counted: unknown[] = [];
    const clients = new TokenClients(
      {
        known: (storeId, token) =>
          storeId === STORE && token.endsWith('_known')
            ? { tokenId: OWNER, isApp: token.startsWith('sba_') }
            : null,
      },
      { record: (...each) => counted.push(each) },
    );
    const params = { storeId: encodeTypeId(ID_PREFIXES.store, STORE) };
    const ask = (token: string, of: object = params) =>
      clients.identify({ headers: { authorization: `Bearer ${token}` }, params: of });

    const client = { storeId: STORE, tokenId: OWNER, isApp: false };
    expect(ask('sbt_known')).toEqual(client);
    expect(ask('sbt_other')).toBeNull();
    expect(ask('sbt_known', {})).toBeNull();
    expect(ask('sbt_known', { storeId: 'nonsense' })).toBeNull();

    clients.record(client, listOrders, 200);
    clients.record(client, listPublicPlans, 200);
    // An app's requests are limited and logged; how many there were is its maker's affair.
    const app = ask('sba_known');
    expect(app).toMatchObject({ isApp: true });
    if (app !== null) clients.record(app, listOrders, 200);
    expect(counted).toEqual([[STORE, OWNER, 'listOrders', 200]]);
  });
});

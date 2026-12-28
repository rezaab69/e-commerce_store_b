// API tokens end to end (P8-WP1 Verify): a program changes a store with a token and nothing else;
// what it may not do, or no longer, is refused; its secret is rotated without an interruption; and
// the store sees what it did and what it called.
import { randomUUID } from 'node:crypto';

import type { ApiToken, AuditLogEntry } from '@sb/contracts';
import { decodeTypeId, systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import type { z } from 'zod';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { setApiAccess } from '../../../test/staff-limit.ts';
import { UsageRecorder } from './application/usage-recorder.ts';

type Token = z.output<typeof ApiToken>;

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('programmed');
  other = await harness.merchantWithStore('unprogrammed');
  await setApiAccess(harness.api, database.system, merchant.storeUuid);
  await setApiAccess(harness.api, database.system, other.storeUuid);
});

beforeEach(async () => {
  await harness.resetRateLimits();
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

const pathOf = (suffix: string, { storeId }: Merchant = merchant) =>
  `/admin/v1/stores/${storeId}${suffix}`;

/** As the owner, in the admin. */
const manage = (method: string, suffix: string, body?: object, by: Merchant = merchant) =>
  harness.call(method, pathOf(suffix, by), {
    cookie: by.cookie,
    ...(body === undefined ? {} : { body }),
  });

async function create(
  permissions: readonly string[],
  change: object = {},
  by: Merchant = merchant,
): Promise<{ token: Token; secret: string }> {
  const made = await manage('POST', '/api-tokens', { name: 'Sync', permissions, ...change }, by);
  expect(made.status, made.text).toBe(201);
  return made.body as unknown as { token: Token; secret: string };
}

/** As a program: no cookie, no origin, no header of a browser. */
async function program(
  secret: string,
  method: string,
  suffix: string,
  {
    body,
    headers = {},
    store = merchant,
  }: { body?: object; headers?: Record<string, string>; store?: Merchant } = {},
): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const response = await fetch(`${harness.url}${pathOf(suffix, store)}`, {
    method,
    headers: {
      authorization: `Bearer ${secret}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text === '' ? {} : (JSON.parse(text) as Record<string, unknown>),
    headers: response.headers,
  };
}

describe('a program with an API token', () => {
  it('reads and changes the store it is of, within its permissions', async () => {
    const { secret } = await create(['products:read', 'products:write']);
    const made = await program(secret, 'POST', '/products', {
      body: { title: 'Made by a program' },
    });
    expect(made.status).toBe(201);
    const read = await program(secret, 'GET', `/products/${String(made.body.id)}`);
    expect(read).toMatchObject({ status: 200, body: { title: 'Made by a program' } });

    expect(await program(secret, 'GET', '/orders')).toMatchObject({
      status: 403,
      body: { code: 'forbidden', meta: { permission: 'orders:read' } },
    });
  });

  it('does nothing that is for people, whatever it was given', async () => {
    const { secret } = await create(['store:read']);
    for (const suffix of ['/api-tokens', '/members', '/invitations']) {
      expect((await program(secret, 'GET', suffix)).status, suffix).toBe(403);
    }
  });

  it('is unknown to another store, and beside the session of a browser', async () => {
    const { secret } = await create(['store:read']);
    expect((await program(secret, 'GET', '', { store: other })).status).toBe(401);
    expect(
      (await program(secret, 'GET', '', { headers: { cookie: merchant.cookie } })).status,
    ).toBe(401);
    expect((await program('sbt_nonsense', 'GET', '')).status).toBe(401);
    expect((await program(secret, 'GET', '')).status).toBe(200);
  });

  it('replays the answer to a repeated idempotency key', async () => {
    const { secret } = await create(['products:write']);
    const again = { body: { title: 'Once' }, headers: { 'idempotency-key': randomUUID() } };
    const first = await program(secret, 'POST', '/products', again);
    const second = await program(secret, 'POST', '/products', again);
    expect(first.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
  });

  it('works while the plan has API access', async () => {
    const { secret } = await create(['store:read'], {}, other);
    await setApiAccess(harness.api, database.system, other.storeUuid, false);
    expect(await program(secret, 'GET', '', { store: other })).toMatchObject({
      status: 403,
      body: { code: 'plan_limit_exceeded' },
    });
    const refused = await manage(
      'POST',
      '/api-tokens',
      { name: 'x', permissions: ['store:read'] },
      other,
    );
    expect(refused.body.code).toBe('plan_limit_exceeded');
    await setApiAccess(harness.api, database.system, other.storeUuid);
    expect((await program(secret, 'GET', '', { store: other })).status).toBe(200);
  });
});

describe('the life of a token', () => {
  it('shows its secret once, and stores only its hash', async () => {
    const { token, secret } = await create(['store:read'], { name: 'Secretive' });
    const listed = await manage('GET', '/api-tokens');
    const shown = (listed.body.data as Token[]).find(({ id }) => id === token.id);
    expect(shown).toMatchObject({
      name: 'Secretive',
      hint: secret.slice(-4),
      createdBy: { userId: merchant.userId },
    });
    expect(listed.text).not.toContain(secret);
    const { rows } = await system.query('select * from tenant.api_tokens where store_id = $1', [
      merchant.storeUuid,
    ]);
    expect(JSON.stringify(rows)).not.toContain(secret);
  });

  it('is rotated without an interruption, and revoked at once', async () => {
    const { token, secret } = await create(['store:read']);
    const rotated = await manage('POST', `/api-tokens/${token.id}/rotate`, { overlapHours: 1 });
    expect(rotated.status, rotated.text).toBe(200);
    const fresh = String(rotated.body.secret);
    expect((await program(secret, 'GET', '')).status).toBe(200);
    expect((await program(fresh, 'GET', '')).status).toBe(200);

    await system.query(
      `update tenant.api_tokens set previous_expires_at = now() - interval '1 second' where id = $1`,
      [uuidOf(token.id)],
    );
    expect((await program(secret, 'GET', '')).status).toBe(401);
    expect((await program(fresh, 'GET', '')).status).toBe(200);

    expect((await manage('DELETE', `/api-tokens/${token.id}`)).status).toBe(204);
    expect((await program(fresh, 'GET', '')).status).toBe(401);
    expect((await manage('DELETE', `/api-tokens/${token.id}`)).status).toBe(404);
  });

  it('ends when it was made to', async () => {
    const { token, secret } = await create(['store:read'], { expiresInDays: 1 });
    expect((await program(secret, 'GET', '')).status).toBe(200);
    await system.query(
      `update tenant.api_tokens set expires_at = now() - interval '1 second' where id = $1`,
      [uuidOf(token.id)],
    );
    expect((await program(secret, 'GET', '')).status).toBe(401);
  });

  it('needs somebody who proved who they are, and who may manage apps', async () => {
    const designer = await harness.staff(merchant, 'designer');
    const request = { name: 'x', permissions: ['store:read'] };
    const refused = await harness.call('POST', pathOf('/api-tokens'), {
      cookie: designer.cookie,
      body: request,
    });
    expect(refused.status).toBe(403);

    await system.query(
      `update platform.sessions set authenticated_at = now() - interval '1 day' where user_id = $1`,
      [uuidOf(merchant.userId)],
    );
    const stale = await manage('POST', '/api-tokens', request);
    expect(stale.body.code).toBe('reauthentication_required');
    await system.query(`update platform.sessions set authenticated_at = now() where user_id = $1`, [
      uuidOf(merchant.userId),
    ]);
  });
});

describe('what the store sees of it', () => {
  it('names the token in the audit log, also after it is gone', async () => {
    const { token, secret } = await create(['products:write'], { name: 'Named in the log' });
    await program(secret, 'POST', '/products', { body: { title: 'Audited' } });
    await manage('DELETE', `/api-tokens/${token.id}`);

    const log = await manage('GET', '/audit-log?area=product');
    const [entry] = log.body.data as z.output<typeof AuditLogEntry>[];
    expect(entry).toMatchObject({
      action: 'product.created',
      actor: { type: 'app', id: null, apiTokenId: token.id, name: 'Named in the log', email: null },
    });
  });

  it('counts what it called, and when it was last used', async () => {
    const { token, secret } = await create(['store:read']);
    for (let index = 0; index < 3; index += 1) await program(secret, 'GET', '');
    await program(secret, 'GET', '/orders');
    const recorder = harness.api.get(UsageRecorder, { strict: false });
    await recorder.flush();
    await program(secret, 'GET', '');
    await recorder.flush();

    const usage = await manage('GET', `/api-tokens/${token.id}/usage?days=2`);
    expect(usage.status, usage.text).toBe(200);
    expect(usage.body).toMatchObject({
      operations: [
        { operationId: 'getStore', requests: 4, refused: 0, deprecated: null },
        { operationId: 'listOrders', requests: 1, refused: 1 },
      ],
    });
    expect(usage.body.days).toHaveLength(2);
    const listed = await manage('GET', '/api-tokens');
    const shown = (listed.body.data as Token[]).find(({ id }) => id === token.id);
    expect(Date.parse(shown?.lastUsedAt ?? '')).toBeGreaterThan(
      systemClock.now().getTime() - 60_000,
    );
  });

  it('has a rate limit of its own', async () => {
    const [one, two] = [await create(['store:read']), await create(['store:read'])];
    await program(one.secret, 'GET', '');
    await program(two.secret, 'GET', '');
    await harness.resetRateLimits();
    const burst = await Promise.all(
      Array.from({ length: 80 }, () => program(one.secret, 'GET', '')),
    );
    expect(burst.some(({ status }) => status === 429)).toBe(true);
    expect((await program(two.secret, 'GET', '')).status).toBe(200);
  });
});

function uuidOf(id: string): string {
  const prefix = id.split('_')[0];
  const decoded = decodeTypeId(prefix === 'usr' ? 'usr' : 'tok', id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

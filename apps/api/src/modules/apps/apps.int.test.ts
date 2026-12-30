// P8-WP3 Verify, against PostgreSQL, Valkey, the API and the worker: a sample app, the program printed
// in the guide “Apps” and run as it is, installs in a store, reads what it was given and nothing else,
// hears of events, and is gone once it is uninstalled.
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { assertContract } from '../../../test/contract-check.ts';
import { setApiAccess } from '../../../test/staff-limit.ts';

const GUIDE = new URL('../../../../web/content/developers/apps.md', import.meta.url);
const { database } = inject('testServices');
const APP_ADDRESS = 'https://counter.example.com';

let harness: Harness;
let merchant: Merchant;
let other: Merchant;
let system: Pool;
let folder: string;
let port = 0;
let app: { id: string; secret: string };
let running: ChildProcessWithoutNullStreams | undefined;
let heard = '';

const local = () => `http://localhost:${String(port)}`;

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port: free } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return free;
}

async function eventually(isDone: () => Promise<boolean> | boolean): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      if (await isDone()) return;
    } catch {
      // Not there yet.
    }
    await sleep(100);
  }
  throw new Error(`It did not happen. The app wrote: ${heard}`);
}

/** Starts the guide's app with its client identifier and secret, as its developer would. */
async function startApp(): Promise<void> {
  const guide = await readFile(GUIDE, 'utf8');
  const program = /^```js\n([\s\S]*?)\n```$/m.exec(guide)?.[1] ?? '';
  const file = path.join(folder, 'app.mjs');
  await writeFile(file, program);
  running = spawn(process.execPath, [file], {
    env: {
      APP_URL: local(),
      CLIENT_ID: app.id,
      CLIENT_SECRET: app.secret,
      PORT: String(port),
      ADMIN_URL: harness.env.ADMIN_URL.replace(/\/$/, ''),
      API_URL: harness.url,
    },
  });
  for (const stream of [running.stdout, running.stderr]) {
    stream.on('data', (chunk: Buffer) => {
      heard += chunk.toString('utf8');
    });
  }
  await eventually(async () => (await fetch(`${local()}/page`)).ok);
}

const as = (who: Merchant) => (method: string, suffix: string, body?: unknown) =>
  harness.call(method, `/admin/v1/stores/${who.storeId}${suffix}`, {
    cookie: who.cookie,
    ...(body === undefined ? {} : { body }),
  });

const ofOrganization = (who: Merchant) => (method: string, suffix: string, body?: unknown) =>
  harness.call(method, `/admin/v1/organizations/${who.organizationId}${suffix}`, {
    cookie: who.cookie,
    ...(body === undefined ? {} : { body }),
  });

/** The token endpoint as a program calls it: a form, and no browser's headers. */
async function token(fields: Readonly<Record<string, string>>, at = 'token', basic?: string) {
  const url = `${harness.url}/oauth/v1/${at}`;
  const response = await fetch(url, {
    method: 'POST',
    body: new URLSearchParams(fields),
    ...(basic === undefined ? {} : { headers: { authorization: `Basic ${basic}` } }),
  });
  const text = await response.text();
  assertContract('POST', url, response, text);
  return {
    status: response.status,
    headers: response.headers,
    body: JSON.parse(text) as Record<string, unknown>,
  };
}

const client = () => ({ client_id: app.id, client_secret: app.secret });

/** What the admin does with the address an app sent the browser to. */
function requestIn(location: string) {
  const query = new URL(location).searchParams;
  const value = (name: string) => query.get(name) ?? '';
  return {
    clientId: value('client_id'),
    redirectUri: value('redirect_uri'),
    codeChallenge: value('code_challenge'),
    codeChallengeMethod: value('code_challenge_method'),
    scope: value('scope'),
    state: value('state'),
  };
}

/** Installs the running app, from its own page to the answer of its callback. */
async function install(): Promise<string> {
  const begun = await fetch(`${local()}/install`, { redirect: 'manual' });
  const request = requestIn(begun.headers.get('location') ?? '');
  const shown = await as(merchant)(
    'GET',
    `/app-authorizations?${String(new URLSearchParams(request))}`,
  );
  expect(shown.status, shown.text).toBe(200);
  expect(shown.body).toMatchObject({ missing: [], app: { id: app.id, name: 'Product counter' } });
  const agreed = await as(merchant)('POST', '/app-authorizations', request);
  expect(agreed.status, agreed.text).toBe(201);
  const back = await fetch(String(agreed.body.redirectUrl), {
    headers: { cookie: (begun.headers.get('set-cookie') ?? '').split(';')[0] ?? '' },
  });
  return back.text();
}

/** A code of the app, for a verifier the test knows. */
async function codeFor(verifier: string, scope = ''): Promise<string> {
  const agreed = await as(merchant)('POST', '/app-authorizations', {
    clientId: app.id,
    redirectUri: `${local()}/callback`,
    codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
    codeChallengeMethod: 'S256',
    scope,
    state: '',
  });
  expect(agreed.status, agreed.text).toBe(201);
  return new URL(String(agreed.body.redirectUrl)).searchParams.get('code') ?? '';
}

async function tokensFor(verifier: string, scope = '') {
  const traded = await token({
    ...client(),
    grant_type: 'authorization_code',
    code: await codeFor(verifier, scope),
    redirect_uri: `${local()}/callback`,
    code_verifier: verifier,
  });
  expect(traded.status).toBe(200);
  return traded.body as { access_token: string; refresh_token: string; scope: string };
}

const withToken = (accessToken: string, storeId: string, suffix: string, method = 'GET') =>
  fetch(`${harness.url}/admin/v1/stores/${storeId}${suffix}`, {
    method,
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    ...(method === 'GET' ? {} : { body: '{}' }),
  });

interface Installed {
  readonly id: string;
  readonly appId: string;
}

const installed = async (): Promise<Installed | undefined> => {
  const listed = await as(merchant)('GET', '/app-installations');
  expect(listed.status, listed.text).toBe(200);
  return (listed.body.data as Installed[]).find(({ appId }) => appId === app.id);
};

const makeProduct = () =>
  as(merchant)('POST', '/products', { title: `Lamp ${randomUUID()}`, status: 'active' });

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'sb-apps-'));
  port = await freePort();
  harness = await startHarness({
    webhookFetcher: {
      // The app's public address leads to the program on this machine.
      post: async (url, { body, headers }) =>
        (await fetch(url.replace(APP_ADDRESS, local()), { method: 'POST', body, headers })).status,
    },
  });
  system = new Pool({ connectionString: database.system, max: 1 });
  merchant = await harness.merchantWithStore('app-shop');
  other = await harness.merchantWithStore('app-other');
  await setApiAccess(harness.api, database.system, merchant.storeUuid);
  await sleep(200);
  const made = await ofOrganization(merchant)('POST', '/apps', {
    name: 'Product counter',
    storeId: merchant.storeId,
    permissions: ['products:read'],
    redirectUrls: [`${local()}/callback`],
    embedUrl: `${APP_ADDRESS}/page`,
    events: { url: `${APP_ADDRESS}/events`, topics: ['product.created'] },
  });
  expect(made.status, made.text).toBe(201);
  app = {
    id: (made.body.app as { id: string }).id,
    secret: String(made.body.clientSecret),
  };
  await startApp();
});

beforeEach(async () => {
  await harness.resetRateLimits();
});

afterAll(async () => {
  running?.kill();
  await harness.close();
  await system.end();
  await rm(folder, { recursive: true, force: true });
});

describe('the sample app of the guide (API-006)', () => {
  it('installs, shows its page, hears of events, and uninstalls cleanly', async () => {
    await makeProduct();
    expect(await install()).toBe(`Installed in ${merchant.storeId}.`);

    // Its page: the admin gives it a session token, with which it asks its own server.
    const installation = await installed();
    expect(installation).toMatchObject({
      canOpen: true,
      isEmbedded: true,
      permissions: ['products:read'],
    });
    const session = await as(merchant)(
      'POST',
      `/app-installations/${installation?.id ?? ''}/session-token`,
    );
    expect(session.status, session.text).toBe(200);
    const count = (sessionToken: string) =>
      fetch(`${local()}/count`, { headers: { authorization: `Bearer ${sessionToken}` } });
    const counted = await count(String(session.body.token));
    expect([counted.status, await counted.json()]).toEqual([200, { count: 1 }]);
    expect((await count(`${String(session.body.token)}x`)).status).toBe(401);

    // An event, signed with the client secret, once the worker has given it a webhook.
    await eventually(async () => {
      const { rows } = await system.query(
        'select 1 from tenant.webhooks where store_id = $1 and app_installation_id is not null',
        [merchant.storeUuid],
      );
      return rows.length === 1;
    });
    await makeProduct();
    await eventually(() => heard.includes('product.created'));
    const own = await as(merchant)('GET', '/webhooks');
    expect(own.body.data).toEqual([]);

    // Uninstalled: it is told, and nothing of it works or is left.
    const gone = await as(merchant)('DELETE', `/app-installations/${installation?.id ?? ''}`);
    expect(gone.status, gone.text).toBe(204);
    expect(await installed()).toBeUndefined();
    await eventually(() => heard.includes('app.uninstalled'));
    await eventually(async () => (await count(String(session.body.token))).status === 401);
    const { rows } = await system.query(
      `select (select count(*) from tenant.app_tokens where store_id = $1)::int as tokens,
              (select count(*) from tenant.app_codes where store_id = $1)::int as codes`,
      [merchant.storeUuid],
    );
    expect(rows).toEqual([{ tokens: 0, codes: 0 }]);
  });
});

describe('what an installed app may do (ADR-027)', () => {
  it('reads what it was given in its store, and nothing else anywhere', async () => {
    const { access_token: access, scope } = await tokensFor('a'.repeat(43));
    expect(scope).toBe('products:read');

    expect((await withToken(access, merchant.storeId, '/products')).status).toBe(200);
    for (const [suffix, method] of [
      ['/orders', 'GET'],
      ['/customers', 'GET'],
      ['/products', 'POST'],
      ['/app-installations', 'GET'],
      ['/api-tokens', 'GET'],
    ] as const) {
      const refused = await withToken(access, merchant.storeId, suffix, method);
      expect([suffix, refused.status]).toEqual([suffix, 403]);
    }
    expect((await withToken(access, other.storeId, '/products')).status).toBe(401);
  });

  it('gets fewer permissions at once when it is registered for fewer, and none once deleted', async () => {
    const made = await ofOrganization(merchant)('POST', '/apps', {
      name: 'Short-lived',
      storeId: merchant.storeId,
      permissions: ['orders:read', 'products:read'],
      redirectUrls: [`${local()}/callback`],
    });
    const { id } = made.body.app as { id: string };
    const before = app;
    app = { id, secret: String(made.body.clientSecret) };
    try {
      const { access_token: access } = await tokensFor('b'.repeat(43));
      expect((await withToken(access, merchant.storeId, '/orders')).status).toBe(200);
      await ofOrganization(merchant)('PATCH', `/apps/${id}`, { permissions: ['products:read'] });
      expect((await withToken(access, merchant.storeId, '/orders')).status).toBe(403);
      expect((await withToken(access, merchant.storeId, '/products')).status).toBe(200);
      const deleted = await ofOrganization(merchant)('DELETE', `/apps/${id}`);
      expect(deleted.status, deleted.text).toBe(204);
      expect((await withToken(access, merchant.storeId, '/products')).status).toBe(401);
      expect(await installed()).toBeUndefined();
    } finally {
      app = before;
    }
  });

  it('is named in the audit log by its app', async () => {
    const log = await as(merchant)('GET', '/audit-log?limit=50');
    const actions = (log.body.data as { action: string }[]).map(({ action }) => action);

    expect(actions).toEqual(expect.arrayContaining(['app.authorized', 'app.uninstalled']));
  });
});

describe('the token endpoint (RFC 6749)', () => {
  it('takes a form, JSON or Basic, and answers what no cache keeps', async () => {
    const basic = Buffer.from(`${app.id}:${app.secret}`).toString('base64');
    const traded = await token(
      {
        grant_type: 'authorization_code',
        code: await codeFor('c'.repeat(43)),
        redirect_uri: `${local()}/callback`,
        code_verifier: 'c'.repeat(43),
      },
      'token',
      basic,
    );
    expect(traded).toMatchObject({
      status: 200,
      body: { token_type: 'Bearer', expires_in: 3_600, store_id: merchant.storeId },
    });
    expect(traded.headers.get('cache-control')).toBe('no-store');

    const refreshed = await fetch(`${harness.url}/oauth/v1/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...client(),
        grant_type: 'refresh_token',
        refresh_token: traded.body.refresh_token,
      }),
    });
    expect(refreshed.status).toBe(200);
  });

  it('answers the errors of the standard', async () => {
    const grant = { grant_type: 'refresh_token', refresh_token: 'sbr_unknown' };
    const wrongClient = await token({ ...grant, client_id: app.id, client_secret: 'wrong' });
    expect(wrongClient).toMatchObject({ status: 401, body: { error: 'invalid_client' } });
    expect(wrongClient.headers.get('www-authenticate')).toContain('Basic');
    for (const [fields, error] of [
      [grant, 'invalid_grant'],
      [{ grant_type: 'password' }, 'unsupported_grant_type'],
      [{ grant_type: 'authorization_code' }, 'invalid_request'],
    ] as const) {
      expect(await token({ ...client(), ...fields })).toMatchObject({
        status: 400,
        body: { error },
      });
    }
  });

  it('trades a code once, also when it is sent twice at the same moment', async () => {
    const verifier = 'd'.repeat(43);
    const fields = {
      ...client(),
      grant_type: 'authorization_code',
      code: await codeFor(verifier),
      redirect_uri: `${local()}/callback`,
      code_verifier: verifier,
    };
    const statuses = (await Promise.all([token(fields), token(fields)])).map(
      ({ status }) => status,
    );

    expect(statuses.toSorted()).toEqual([200, 400]);
  });

  it('ends the tokens of an installation when it is asked to', async () => {
    const { access_token: access, refresh_token: refresh } = await tokensFor('e'.repeat(43));
    expect(await token({ ...client(), token: refresh }, 'revoke')).toMatchObject({ status: 200 });

    expect((await withToken(access, merchant.storeId, '/products')).status).toBe(401);
    expect(await installed()).toBeDefined();
  });

  it('is the only place that takes a form', async () => {
    const posted = await fetch(`${harness.url}/auth/v1/sign-in`, {
      method: 'POST',
      body: new URLSearchParams({ email: 'a@example.com' }),
    });

    expect(posted.status).toBe(415);
  });
});

describe('partners (ADR-027)', () => {
  it('have development stores, where a partner’s app needs no plan and nobody pays', async () => {
    const call = ofOrganization(other);
    const definition = {
      name: 'For everybody',
      permissions: ['products:read'],
      redirectUrls: ['https://everybody.example.com/callback'],
    };
    const store = {
      name: 'Workshop',
      handle: `workshop-${other.storeId.slice(-6)}`,
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'en',
      isDevelopment: true,
    };
    expect((await call('POST', '/apps', definition)).status).toBe(403);
    expect((await call('POST', '/stores', store)).status).toBe(403);

    const partner = { name: 'Example Ltd', contactEmail: 'apps@example.com' };
    const early = await call('PUT', '/partner', partner);
    expect(early.status).toBe(403);
    expect(early.body).toMatchObject({ meta: { reason: 'email_not_verified' } });
    await system.query('update platform.users set email_verified_at = now() where email = $1', [
      other.email,
    ]);
    const saved = await call('PUT', '/partner', partner);
    expect(saved.status, saved.text).toBe(200);
    expect((await call('GET', '/partner')).body).toMatchObject(partner);
    const created = await call('POST', '/stores', store);
    expect(created.status, created.text).toBe(201);
    expect(created.body).toMatchObject({ isDevelopment: true });
    const made = await call('POST', '/apps', definition);
    expect(made.status, made.text).toBe(201);

    const storeId = String(created.body.id);
    const request = {
      clientId: (made.body.app as { id: string }).id,
      redirectUri: definition.redirectUrls[0],
      codeChallenge: 'f'.repeat(43),
      codeChallengeMethod: 'S256',
    };
    const authorize = (who: Merchant, id: string) =>
      harness.call('POST', `/admin/v1/stores/${id}/app-authorizations`, {
        cookie: who.cookie,
        body: request,
      });
    expect((await authorize(other, storeId)).status).toBe(201);
    // Not listed: no other organization can install it.
    expect((await authorize(merchant, merchant.storeId)).status).toBe(403);

    const launched = await harness.call('POST', `/admin/v1/stores/${storeId}/launch`, {
      cookie: other.cookie,
    });
    expect(launched.status).toBe(409);
  });

  it('keep their apps to the owners and admins of the organization', async () => {
    const path = `/admin/v1/organizations/${merchant.organizationId}/apps`;

    expect((await harness.call('GET', path, { cookie: other.cookie })).status).toBe(404);
    expect((await harness.call('GET', path, {})).status).toBe(401);
  });
});

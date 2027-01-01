// The audit log is complete (security §12; P1-WP5): every Admin API route that changes something
// declares its action in the contracts, and here each such route, discovered from the contracts,
// is called once successfully over HTTP. Its entry must then exist, under the request's identifier:
// in the store's `tenant.audit_logs` for a route of a store, else in `platform.audit_logs`. The test
// fails if an audited route has no scenario below, so a new route cannot go unaudited unnoticed.
import { createHash, randomUUID } from 'node:crypto';

import {
  CART_TOKEN_HEADER,
  PUBLISHABLE_KEY_HEADER,
  ROUTE_CONTRACTS,
  type RouteContract,
  storeScopeOf,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, systemClock, type Uuid } from '@sb/core';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { developmentStore, makePartner, submit, themeFiles } from '../test/partner-theme.ts';
import { liftStaffLimit, setApiAccess } from '../test/staff-limit.ts';
import { shipUpdatableTheme } from '../test/updatable-theme.ts';

type Reply = Awaited<ReturnType<Harness['call']>>;

let harness: Harness;
let merchant: Merchant;
// sb_system reads every store's rows: the test looks at the log from outside the stores.
const system = new pg.Pool({ connectionString: inject('testServices').database.system });

beforeAll(async () => {
  harness = await startHarness();
  merchant = await harness.merchantWithStore('audited');
  await liftStaffLimit(harness.api, harness.env.SYSTEM_DATABASE_URL ?? '', merchant.storeUuid);
  await setApiAccess(harness.api, harness.env.SYSTEM_DATABASE_URL ?? '', merchant.storeUuid);
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

// Each scenario makes several Admin API requests from 127.0.0.1: without fresh buckets a fast
// runner spends the burst within the suite and a route answers 429.
beforeEach(async () => {
  await harness.resetRateLimits();
});

const AUDITED: readonly RouteContract[] = ROUTE_CONTRACTS.filter(
  // The Platform API's are in console.int.test.ts.
  (route) => route.audit !== undefined && route.surface === 'admin',
);

function as(cookie: string) {
  return (method: string, path: string, body?: unknown): Promise<Reply> =>
    harness.call(method, path, { cookie, ...(body === undefined ? {} : { body }) });
}

async function roleId(key: string): Promise<string> {
  const roles = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/roles`, {
    cookie: merchant.cookie,
  });
  return (
    (roles.body.data as { id: string; key: string }[]).find((role) => role.key === key)?.id ?? ''
  );
}

async function invitation(): Promise<string> {
  const created = await as(merchant.cookie)(
    'POST',
    `/admin/v1/stores/${merchant.storeId}/invitations`,
    {
      email: `audited-${randomUUID()}@example.com`,
      roleId: await roleId('analyst'),
    },
  );
  return String(created.body.id);
}

/** A fresh upload slot of the merchant's store: its media, pending. */
async function mediaSlot(): Promise<{ id: string; version: number }> {
  const created = await as(merchant.cookie)(
    'POST',
    `/admin/v1/stores/${merchant.storeId}/media/uploads`,
    { filename: 'audited.png', contentType: 'image/png', byteSize: 1_000 },
  );
  return created.body.media as { id: string; version: number };
}

/** A fresh product of the merchant's store. */
async function product(): Promise<{ id: string; version: number }> {
  const created = await as(merchant.cookie)(
    'POST',
    `/admin/v1/stores/${merchant.storeId}/products`,
    { title: 'Audited lamp' },
  );
  return created.body as unknown as { id: string; version: number };
}

function createApiToken() {
  return as(merchant.cookie)('POST', `/admin/v1/stores/${merchant.storeId}/api-tokens`, {
    name: 'Audited sync',
    permissions: ['products:read'],
  });
}

async function actOnApiToken(method: string, suffix: string, body?: object) {
  const made = await createApiToken();
  const { id } = made.body.token as { id: string };
  const path = `/admin/v1/stores/${merchant.storeId}/api-tokens/${id}${suffix}`;
  return as(merchant.cookie)(method, path, body);
}

const createWebhook = () =>
  as(merchant.cookie)('POST', storePath('/webhooks'), {
    name: 'Audited ERP',
    url: 'https://erp.example.com/hooks',
    topics: ['order.placed'],
  });

/** Acts on a fresh webhook, of which a store has no more than 20. */
async function actOnWebhook(act: (path: string) => Promise<Reply>): Promise<Reply> {
  const made = await createWebhook();
  const { id } = made.body.webhook as { id: string };
  return act(storePath(`/webhooks/${id}`));
}

const organizationPath = (suffix: string): string =>
  `/admin/v1/organizations/${merchant.organizationId}${suffix}`;

const createApp = () =>
  as(merchant.cookie)('POST', organizationPath('/apps'), {
    name: 'Audited app',
    storeId: merchant.storeId,
    permissions: ['products:read'],
    redirectUrls: ['https://app.example.com/callback'],
  });

async function actOnApp(method: string, suffix: string, body?: object): Promise<Reply> {
  const made = await createApp();
  const { id } = made.body.app as { id: string };
  return as(merchant.cookie)(method, organizationPath(`/apps/${id}${suffix}`), body);
}

/** Partners have confirmed their email address (ADR-027). */
async function becomePartner(): Promise<Reply> {
  await system.query('update platform.users set email_verified_at = now() where email = $1', [
    merchant.email,
  ]);
  return as(merchant.cookie)('PUT', organizationPath('/partner'), {
    name: 'Audited Ltd',
    contactEmail: 'apps@example.com',
  });
}

/** The address of a partner app's listing, sent for review. */
async function submittedListing(): Promise<{ readonly path: string; readonly reply: Reply }> {
  await becomePartner();
  const made = await as(merchant.cookie)('POST', organizationPath('/apps'), {
    name: 'Audited partner app',
    permissions: ['products:read'],
    redirectUrls: ['https://app.example.com/callback'],
  });
  const path = organizationPath(`/apps/${(made.body.app as { id: string }).id}/listing`);
  const reply = await as(merchant.cookie)('POST', path, {
    tagline: 'Counts products',
    description: 'It counts the products of the store and shows the number in the admin.',
    category: 'products',
    installUrl: 'https://app.example.com/install',
    supportEmail: 'help@example.com',
    privacyUrl: 'https://app.example.com/privacy',
  });
  return { path, reply };
}

const APP_VERIFIER = 'v'.repeat(43);

const authorizeApp = (clientId: string) =>
  as(merchant.cookie)('POST', storePath('/app-authorizations'), {
    clientId,
    redirectUri: 'https://app.example.com/callback',
    codeChallenge: createHash('sha256').update(APP_VERIFIER).digest('base64url'),
    codeChallengeMethod: 'S256',
  });

/** The installation of a fresh app. */
async function installedApp(): Promise<string> {
  const made = await createApp();
  const { id } = made.body.app as { id: string };
  const agreed = await authorizeApp(id);
  await harness.call('POST', '/oauth/v1/token', {
    body: {
      grant_type: 'authorization_code',
      client_id: id,
      client_secret: made.body.clientSecret,
      code: new URL(String(agreed.body.redirectUrl)).searchParams.get('code'),
      redirect_uri: 'https://app.example.com/callback',
      code_verifier: APP_VERIFIER,
    },
  });
  const listed = await as(merchant.cookie)('GET', storePath('/app-installations'));
  const installed = listed.body.data as { id: string; appId: string }[];
  return installed.find(({ appId }) => appId === id)?.id ?? '';
}

/** A new export, queued; or a new import waiting for its file. */
async function bulkJob(kind: 'product_export' | 'product_import'): Promise<{ id: string }> {
  const created = await harness.call('POST', `/admin/v1/stores/${merchant.storeId}/bulk-jobs`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body:
      kind === 'product_export'
        ? { kind, filters: {} }
        : { kind, file: { filename: 'products.csv', byteSize: 10 }, dryRun: false },
  });
  return (created.body as unknown as { job: { id: string } }).job;
}

/** A fresh manual collection of the merchant's store. */
async function collection(): Promise<{ id: string; version: number }> {
  const created = await as(merchant.cookie)(
    'POST',
    `/admin/v1/stores/${merchant.storeId}/collections`,
    { title: 'Audited lamps' },
  );
  return created.body as unknown as { id: string; version: number };
}

/** One successful call of each audited route, by operationId. */
function themesPath(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/themes${suffix}`;
}

/** The store's published theme, as the Admin API shows it. */
async function publishedTheme(): Promise<{ id: string; version: number }> {
  const list = await as(merchant.cookie)('GET', themesPath());
  const found = (list.body.data as { id: string; role: string; version: number }[]).find(
    ({ role }) => role === 'published',
  );
  if (found === undefined) throw new Error(list.text);
  return found;
}

async function installedTheme(): Promise<{ id: string; version: number }> {
  const catalog = await as(merchant.cookie)('GET', themesPath('/catalog'));
  const [theme] = catalog.body.data as { id: string }[];
  const installed = await as(merchant.cookie)('POST', themesPath(), { themeId: theme?.id });
  return { id: String(installed.body.id), version: Number(installed.body.version) };
}

/** Changes the settings of the store's published theme, in its working copy. */
async function changeThemeSettings(): Promise<{ id: string; reply: Reply }> {
  const { id } = await publishedTheme();
  const current = await as(merchant.cookie)('GET', themesPath(`/${id}/settings`));
  const reply = await harness.call('PUT', themesPath(`/${id}/settings`), {
    cookie: merchant.cookie,
    headers: { 'if-match': `"${String(current.body.version)}"` },
    body: { settings: { colorAccent: `#${randomUUID().slice(0, 6)}` } },
  });
  return { id, reply };
}

async function auditedPreviewLink(): Promise<{ id: string; reply: Reply }> {
  const { id } = await publishedTheme();
  const reply = await as(merchant.cookie)('POST', themesPath(`/${id}/preview-links`), {
    expiresInDays: 7,
  });
  return { id, reply };
}

function menusPath(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/menus${suffix}`;
}

function createAuditedMenu(): Promise<Reply> {
  return as(merchant.cookie)('POST', menusPath(), {
    title: 'Audited',
    items: [{ title: 'Home', link: { type: 'home' } }],
  });
}

const contentPath = (suffix: string) => `/admin/v1/stores/${merchant.storeId}${suffix}`;

/** Something fresh of the store's content, by the path of its kind. */
async function content(kind: '/pages' | '/blogs' | 'article' | '/redirects') {
  const create = async (suffix: string, body: object) => {
    const reply = await as(merchant.cookie)('POST', contentPath(suffix), body);
    return { reply, path: contentPath(`${suffix}/${String(reply.body.id)}`) };
  };
  if (kind === '/redirects') return create(kind, { from: `/old-${randomUUID()}`, to: '/' });
  if (kind !== 'article') return create(kind, { title: 'Audited' });
  const { reply } = await create('/blogs', { title: 'Audited' });
  return create(`/blogs/${String(reply.body.id)}/articles`, { title: 'Audited' });
}

/** Changes, or deletes, something fresh of the store's content at its version. */
async function changeContent(method: 'PATCH' | 'DELETE', kind: '/pages' | '/blogs' | 'article') {
  const { path } = await content(kind);
  return harness.call(method, path, {
    cookie: merchant.cookie,
    headers: { 'if-match': '"1"' },
    ...(method === 'PATCH' ? { body: { title: 'Changed' } } : {}),
  });
}

function auditedDomain(): Promise<Reply> {
  return as(merchant.cookie)('POST', contentPath('/domains'), {
    hostname: `${randomUUID()}.localhost`,
  });
}

/** A fresh alternate template of the store's published theme. */
async function alternateTemplate(): Promise<{ id: string; reply: Reply }> {
  const { id } = await publishedTheme();
  const name = `a${randomUUID().slice(0, 8)}`;
  const body = { type: 'page', name };
  return { id, reply: await as(merchant.cookie)('POST', themesPath(`/${id}/templates`), body) };
}

function createKey(): Promise<Reply> {
  return as(merchant.cookie)('POST', `/admin/v1/stores/${merchant.storeId}/publishable-keys`, {
    name: 'Audited',
  });
}

function customersPath(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/customers${suffix}`;
}

/** A fresh customer of the merchant's store. */
function createAuditedCustomer(): Promise<Reply> {
  return as(merchant.cookie)('POST', customersPath(), {
    email: `shopper-${randomUUID()}@example.com`,
  });
}

function createAuditedSegment(): Promise<Reply> {
  return as(merchant.cookie)('POST', storePath('/segments'), {
    name: `Regulars ${randomUUID()}`,
    match: 'all',
    conditions: [{ field: 'ordersCount', relation: 'at_least', value: 2 }],
  });
}

/** A fresh customer's fresh address: the path of the customer's addresses, and its own. */
async function customerAddress(): Promise<{ reply: Reply; path: string }> {
  const { body } = await createAuditedCustomer();
  const addresses = customersPath(`/${String(body.id)}/addresses`);
  const reply = await as(merchant.cookie)('POST', addresses, {
    address1: 'Lampenweg 1',
    postalCode: '10115',
    city: 'Berlin',
    countryCode: 'DE',
  });
  return { reply, path: `${addresses}/${String(reply.body.id)}` };
}

/** The store on a plan it paid for, which a test cannot do at a bank. */
async function onPaidPlan(cancelAtPeriodEnd = false): Promise<void> {
  await system.query(
    `update platform.subscriptions
        set status = 'active', billing_interval = 'month', anchor_day = 1,
            current_period_start = now(), current_period_end = now() + interval '1 month',
            cancel_at_period_end = $2
      where store_id = $1`,
    [merchant.storeUuid, cancelAtPeriodEnd],
  );
}

/** Settings of the merchant's store below `/settings` are changed at the version read. */
async function changeSettings(group: string, body: Record<string, unknown>): Promise<Reply> {
  const path = `/admin/v1/stores/${merchant.storeId}/settings/${group}`;
  const read = await harness.call('GET', path, { cookie: merchant.cookie });
  return harness.call('PATCH', path, {
    cookie: merchant.cookie,
    headers: { 'if-match': read.headers.get('etag') ?? '' },
    body,
  });
}

function storePath(suffix: string): string {
  return `/admin/v1/stores/${merchant.storeId}${suffix}`;
}

/** A zone of the country: each scenario names its own, as a country is in one zone only. */
function createZone(countryCode: string): Promise<Reply> {
  return as(merchant.cookie)('POST', storePath('/shipping/zones'), {
    name: `To ${countryCode}`,
    countries: [{ countryCode }],
  });
}

async function createRate(countryCode: string): Promise<{ reply: Reply; path: string }> {
  const zone = await createZone(countryCode);
  const rates = storePath(`/shipping/zones/${String(zone.body.id)}/rates`);
  const body = { name: 'Standard', kind: 'flat', price: { amount: 490 } };
  const reply = await as(merchant.cookie)('POST', rates, body);
  return { reply, path: storePath(`/shipping/rates/${String(reply.body.id)}`) };
}

async function createTax(countryCode: string): Promise<{ reply: Reply; path: string }> {
  const rates = storePath('/taxes/rates');
  const reply = await as(merchant.cookie)('POST', rates, { countryCode, name: 'VAT', rate: '0.2' });
  return { reply, path: `${rates}/${String(reply.body.id)}` };
}

function createCode(code: string): Promise<Reply> {
  const value = { kind: 'percentage', percentageBps: 1_000 };
  return as(merchant.cookie)('POST', storePath('/discounts'), { code, value });
}

/** A batch of unique codes of a fresh discount. */
async function createCodes(): Promise<{ reply: Reply; path: string }> {
  const value = { kind: 'percentage', percentageBps: 1_000 };
  const discount = await as(merchant.cookie)('POST', storePath('/discounts'), {
    title: 'Audited letter',
    uniqueCodes: true,
    value,
  });
  const batches = storePath(`/discounts/${String(discount.body.id)}/code-batches`);
  const reply = await as(merchant.cookie)('POST', batches, { quantity: 2 });
  return { reply, path: `${batches}/${String(reply.body.id)}` };
}

async function createOwnRole(name: string): Promise<{ reply: Reply; path: string }> {
  const roles = storePath('/roles');
  const reply = await as(merchant.cookie)('POST', roles, { name, permissions: ['orders:read'] });
  return { reply, path: `${roles}/${String(reply.body.id)}` };
}

async function createPaymentMethod(provider: string): Promise<{ reply: Reply; path: string }> {
  const providers = storePath('/payments/providers');
  const reply = await as(merchant.cookie)('POST', providers, {
    provider,
    displayName: 'Audited',
    ...(provider === 'zarinpal' ? { mode: 'test', credentials: { merchantId: randomUUID() } } : {}),
  });
  return { reply, path: `${providers}/${String(reply.body.id)}` };
}

let shopKey: string | undefined;

/** A fresh order of the merchant's store, of something free that does not ship; `paid` or not. */
async function auditedOrder({ paid }: { readonly paid: boolean }): Promise<string> {
  shopKey ??= String((await createKey()).body.key);
  const shop = async (method: string, path: string, body: object, token?: string) => {
    const reply = await harness.call(method, `/storefront/v1${path}`, {
      headers: {
        [PUBLISHABLE_KEY_HEADER]: shopKey ?? '',
        ...(token === undefined ? {} : { [CART_TOKEN_HEADER]: token }),
      },
      body,
    });
    expect(reply.status, reply.text).toBeLessThan(300);
    return reply;
  };
  const created = await as(merchant.cookie)('POST', storePath('/products'), {
    title: 'Audited leaflet',
    status: 'active',
    variants: [{ price: { amount: 0 }, requiresShipping: false, inventoryTracked: false }],
  });
  const [variant] = created.body.variants as { id: string }[];
  const cart = await shop('POST', '/carts', { lines: [{ variantId: variant?.id, quantity: 1 }] });
  const token = String(cart.body.token);
  const path = `/carts/${String(cart.body.id)}`;
  await shop('PATCH', path, { email: `order-${randomUUID()}@example.com` }, token);
  const done = await shop('POST', `${path}/complete`, { termsAccepted: true }, token);
  const { name } = done.body.order as { name: string };
  const { rows } = await system.query<{ id: Uuid }>(
    `UPDATE tenant.orders SET financial_status = $3, total_amount = $4
      WHERE store_id = $1 AND name = $2 RETURNING id`,
    // Only an order that costs something waits for its payment.
    [merchant.storeUuid, name, ...(paid ? ['paid', 0] : ['pending', 1_000])],
  );
  const [order] = rows;
  if (order === undefined) throw new Error(name);
  return encodeTypeId('ord', order.id);
}

/** A fresh order whose line waits to be sent. */
async function shippableOrder(): Promise<{ readonly order: string; readonly lineId: string }> {
  const order = await auditedOrder({ paid: true });
  const id = decodeTypeId('ord', order);
  if (!id.ok) throw new Error(order);
  const { rows } = await system.query<{ id: Uuid }>(
    `UPDATE tenant.order_lines SET requires_shipping = true WHERE order_id = $1 RETURNING id`,
    [id.value],
  );
  const [line] = rows;
  if (line === undefined) throw new Error(order);
  return { order, lineId: encodeTypeId('ol', line.id) };
}

const createSavedView = (): Promise<Reply> =>
  as(merchant.cookie)('POST', storePath('/saved-views'), {
    list: 'products',
    name: `Audited ${randomUUID()}`,
    query: { q: 'Private' },
  });

const createSavedSection = (): Promise<Reply> =>
  as(merchant.cookie)('POST', storePath('/saved-sections'), {
    name: `Audited ${randomUUID()}`,
    themeSlug: 'base',
    sections: [{ type: 'rich-text' }],
  });

const AUDITED_DISPUTE = { reason: 'other', amount: { amount: 100 } };

/** An order whose money came in: only such a payment can be disputed. */
async function receivedOrder(): Promise<string> {
  const order = await auditedOrder({ paid: false });
  const received = await actOnOrder('mark-paid', undefined, order);
  expect(received.status, received.text).toBe(200);
  return order;
}

async function actOnOrder(
  action: string,
  body?: object,
  order: string | Promise<string> = auditedOrder({ paid: true }),
): Promise<Reply> {
  return harness.call('POST', storePath(`/orders/${await order}/${action}`), {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    ...(body === undefined ? {} : { body }),
  });
}

/** A fresh order whose payment is held; no provider is asked before the audit is read. */
async function heldOrder(): Promise<string> {
  const order = await auditedOrder({ paid: false });
  const id = decodeTypeId('ord', order);
  if (!id.ok) throw new Error(order);
  await system.query(`UPDATE tenant.orders SET financial_status = 'authorized' WHERE id = $1`, [
    id.value,
  ]);
  return order;
}

function createPickup(): Promise<Reply> {
  const body = { kind: 'pickup', name: 'Audited', price: { amount: 0 } };
  return as(merchant.cookie)('POST', storePath('/shipping/delivery-options'), body);
}

async function pickupPath(): Promise<string> {
  const { body } = await createPickup();
  return storePath(`/shipping/delivery-options/${String(body.id)}`);
}

function createField(): Promise<Reply> {
  return as(merchant.cookie)('POST', storePath('/metafield-definitions'), {
    ownerType: 'product',
    key: `field_${randomUUID().slice(0, 8).replaceAll('-', '_')}`,
    type: 'text',
    name: 'Audited',
    description: '',
    rules: { min: null, max: null, choices: [] },
    isVisible: false,
  });
}

async function createdProduct(which: 'id' | 'variant'): Promise<string> {
  const { body } = await as(merchant.cookie)('POST', storePath('/products'), { title: 'Audited' });
  return which === 'id' ? String(body.id) : String((body.variants as { id: string }[])[0]?.id);
}

function setFields(owner: string): Promise<Reply> {
  return as(merchant.cookie)('PUT', storePath(`${owner}/metafields`), { values: {} });
}

/** A review, written directly: no shopper is in this suite. */
async function reviewPath(): Promise<string> {
  const order = decodeTypeId('ord', await auditedOrder({ paid: true }));
  const product = decodeTypeId('prod', await createdProduct('id'));
  if (!order.ok || !product.ok) throw new Error('no order or product');
  const { rows } = await system.query<{ id: Uuid }>(
    `INSERT INTO tenant.reviews (store_id, product_id, order_id, status, rating, title, body,
       author_name, suspicions, created_at, updated_at)
     SELECT store_id, $2, id, 'pending', 4, '', '', 'Sam', '{}', now(), now()
     FROM tenant.orders WHERE id = $1 RETURNING id`,
    [order.value, product.value],
  );
  return storePath(`/reviews/${encodeTypeId('rev', rows[0]?.id ?? order.value)}`);
}

const DRAFT = {
  email: 'draft@example.com',
  lines: [{ title: 'Audited', quantity: 1, price: { amount: 100 }, requiresShipping: false }],
};

function createDraft(): Promise<Reply> {
  return as(merchant.cookie)('POST', storePath('/draft-orders'), DRAFT);
}

async function actOnDraft(action: string, body: object): Promise<Reply> {
  const draft = await createDraft();
  return harness.call('POST', storePath(`/draft-orders/${String(draft.body.id)}/${action}`), {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body,
  });
}

const SCENARIOS: Readonly<Record<string, () => Promise<Reply>>> = {
  installTheme: async () => {
    const catalog = await as(merchant.cookie)('GET', themesPath('/catalog'));
    const [theme] = catalog.body.data as { id: string }[];
    return as(merchant.cookie)('POST', themesPath(), { themeId: theme?.id, name: 'Audited' });
  },
  updateTheme: async () => {
    const theme = await publishedTheme();
    return harness.call('PATCH', themesPath(`/${theme.id}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(theme.version)}"` },
      body: { name: 'Main' },
    });
  },
  deleteTheme: async () => {
    const theme = await installedTheme();
    return harness.call('DELETE', themesPath(`/${theme.id}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(theme.version)}"` },
    });
  },
  updateThemeSettings: async () => (await changeThemeSettings()).reply,
  updateThemeTemplate: async () => {
    const { id } = await publishedTheme();
    const current = await as(merchant.cookie)('GET', themesPath(`/${id}/templates/index`));
    return harness.call('PUT', themesPath(`/${id}/templates/index`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(current.body.version)}"` },
      body: { document: current.body.document },
    });
  },
  patchThemeSettings: async () => {
    const { id } = await publishedTheme();
    const current = await as(merchant.cookie)('GET', themesPath(`/${id}/settings`));
    return harness.call('PATCH', themesPath(`/${id}/settings`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(current.body.version)}"` },
      body: { patch: [{ op: 'add', path: '/colorAccent', value: '#0f0f0f' }] },
    });
  },
  patchThemeTemplate: async () => {
    const { id } = await publishedTheme();
    const current = await as(merchant.cookie)('GET', themesPath(`/${id}/templates/index`));
    return harness.call('PATCH', themesPath(`/${id}/templates/index`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(current.body.version)}"` },
      body: { patch: [{ op: 'test', path: '/schemaVersion', value: 1 }] },
    });
  },
  publishTheme: async () => {
    const { id } = await changeThemeSettings();
    return as(merchant.cookie)('POST', themesPath(`/${id}/publish`));
  },
  discardThemeChanges: async () => {
    const { id } = await changeThemeSettings();
    return as(merchant.cookie)('POST', themesPath(`/${id}/discard`));
  },
  duplicateTheme: async () => {
    const { id } = await publishedTheme();
    return as(merchant.cookie)('POST', themesPath(`/${id}/duplicate`), { name: 'Audited copy' });
  },
  prepareThemeUpdate: async () => {
    const themeId = await shipUpdatableTheme(harness.api);
    const { body } = await as(merchant.cookie)('POST', themesPath(), { themeId, major: 1 });
    return as(merchant.cookie)('POST', themesPath(`/${String(body.id)}/update`), {
      name: 'Audited update',
    });
  },
  submitTheme: async () => {
    await makePartner(harness, system, merchant);
    const storeId = await developmentStore(harness, merchant);
    return submit(harness, merchant, storeId, themeFiles('audited'));
  },
  restoreThemeRevision: async () => {
    const { id } = await changeThemeSettings();
    await as(merchant.cookie)('POST', themesPath(`/${id}/publish`));
    const revisions = await as(merchant.cookie)('GET', themesPath(`/${id}/revisions`));
    const oldest = (revisions.body.data as { id: string }[]).at(-1)?.id;
    return as(merchant.cookie)('POST', themesPath(`/${id}/revisions/${String(oldest)}/restore`));
  },
  createThemeRevision: async () => {
    const { id } = await publishedTheme();
    return as(merchant.cookie)('POST', themesPath(`/${id}/revisions`), { label: 'Audited' });
  },
  createSavedSection: () => createSavedSection(),
  renameSavedSection: async () => {
    const { body } = await createSavedSection();
    return as(merchant.cookie)('PATCH', storePath(`/saved-sections/${String(body.id)}`), {
      name: `Renamed ${randomUUID()}`,
    });
  },
  deleteSavedSection: async () => {
    const { body } = await createSavedSection();
    return as(merchant.cookie)('DELETE', storePath(`/saved-sections/${String(body.id)}`));
  },
  createPreviewLink: async () => (await auditedPreviewLink()).reply,
  revokePreviewLink: async () => {
    const { id, reply } = await auditedPreviewLink();
    const link = (reply.body.link as { id: string }).id;
    return as(merchant.cookie)('DELETE', themesPath(`/${id}/preview-links/${link}`));
  },
  createThemeTemplate: async () => (await alternateTemplate()).reply,
  deleteThemeTemplate: async () => {
    const { id, reply } = await alternateTemplate();
    return harness.call('DELETE', themesPath(`/${id}/templates/${String(reply.body.key)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': '"1"' },
    });
  },
  createPage: async () => (await content('/pages')).reply,
  updatePage: () => changeContent('PATCH', '/pages'),
  deletePage: () => changeContent('DELETE', '/pages'),
  createBlog: async () => (await content('/blogs')).reply,
  updateBlog: () => changeContent('PATCH', '/blogs'),
  deleteBlog: () => changeContent('DELETE', '/blogs'),
  createArticle: async () => (await content('article')).reply,
  updateArticle: () => changeContent('PATCH', 'article'),
  deleteArticle: () => changeContent('DELETE', 'article'),
  createRedirect: async () => (await content('/redirects')).reply,
  deleteRedirect: async () => {
    const { path } = await content('/redirects');
    return as(merchant.cookie)('DELETE', path);
  },
  importRedirects: () =>
    as(merchant.cookie)('POST', contentPath('/redirects/import'), { csv: '/a,/b' }),
  createDomain: () => auditedDomain(),
  deleteDomain: async () => {
    const { body } = await auditedDomain();
    return as(merchant.cookie)('DELETE', contentPath(`/domains/${String(body.id)}`));
  },
  verifyDomain: async () => {
    const { body } = await auditedDomain();
    return as(merchant.cookie)('POST', contentPath(`/domains/${String(body.id)}/verify`));
  },
  makeDomainPrimary: async () => {
    // The free address, which is ready from the start.
    const list = await as(merchant.cookie)('GET', contentPath('/domains'));
    const [free] = list.body.data as { id: string }[];
    return as(merchant.cookie)('POST', contentPath(`/domains/${String(free?.id)}/primary`));
  },
  createMenu: () => createAuditedMenu(),
  replaceMenu: async () => {
    const { body } = await createAuditedMenu();
    return harness.call('PUT', menusPath(`/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { title: 'Audited', handle: `audited-${randomUUID().slice(0, 8)}`, items: [] },
    });
  },
  deleteMenu: async () => {
    const { body } = await createAuditedMenu();
    return harness.call('DELETE', menusPath(`/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
    });
  },
  replacePolicy: async () => {
    const path = storePath('/policies/refund');
    const { body } = await as(merchant.cookie)('GET', path);
    return harness.call('PUT', path, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { bodyHtml: '<p>Audited</p>' },
    });
  },
  createCustomer: () => createAuditedCustomer(),
  updateCustomer: async () => {
    const { body } = await createAuditedCustomer();
    return harness.call('PATCH', customersPath(`/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { note: 'Audited' },
    });
  },
  createCustomerAddress: async () => (await customerAddress()).reply,
  updateCustomerAddress: async () =>
    as(merchant.cookie)('PATCH', (await customerAddress()).path, { city: 'Hamburg' }),
  deleteCustomerAddress: async () => as(merchant.cookie)('DELETE', (await customerAddress()).path),
  createShippingZone: () => createZone('AT'),
  updateShippingZone: async () => {
    const { body } = await createZone('BE');
    const path = storePath(`/shipping/zones/${String(body.id)}`);
    return as(merchant.cookie)('PATCH', path, { name: 'Belgium' });
  },
  deleteShippingZone: async () => {
    const { body } = await createZone('CZ');
    return as(merchant.cookie)('DELETE', storePath(`/shipping/zones/${String(body.id)}`));
  },
  createShippingRate: async () => (await createRate('DK')).reply,
  updateShippingRate: async () =>
    as(merchant.cookie)('PATCH', (await createRate('EE')).path, { price: { amount: 0 } }),
  deleteShippingRate: async () => as(merchant.cookie)('DELETE', (await createRate('FI')).path),
  createTaxRate: async () => (await createTax('AT')).reply,
  updateTaxRate: async () =>
    as(merchant.cookie)('PATCH', (await createTax('BE')).path, { rate: '0.21' }),
  deleteTaxRate: async () => as(merchant.cookie)('DELETE', (await createTax('CZ')).path),
  changePlan: async () => {
    const { body } = await as(merchant.cookie)('GET', storePath('/billing'));
    const planId = (body.plans as { id: string }[]).at(-1)?.id;
    return as(merchant.cookie)('POST', storePath('/billing/plan'), { planId, interval: 'month' });
  },
  cancelSubscription: async () => {
    await onPaidPlan();
    return as(merchant.cookie)('POST', storePath('/billing/cancel'));
  },
  resumeSubscription: async () => {
    await onPaidPlan(true);
    return as(merchant.cookie)('POST', storePath('/billing/resume'));
  },
  updateBillingDetails: async () => {
    const { body } = await as(merchant.cookie)('GET', storePath('/billing/details'));
    return harness.call('PATCH', storePath('/billing/details'), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { legalName: 'Audited Lamps GmbH' },
    });
  },
  updateTaxSettings: () => changeSettings('taxes', { taxShipping: true }),
  updateInvoiceSettings: () => changeSettings('invoices', { prefix: 'A-' }),
  updateReviewSettings: () => changeSettings('reviews', { requestAfterDays: 10 }),
  createMetafieldDefinition: () => createField(),
  updateMetafieldDefinition: async () => {
    const { body } = await createField();
    return harness.call('PATCH', storePath(`/metafield-definitions/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { name: 'Renamed' },
    });
  },
  deleteMetafieldDefinition: async () => {
    const { body } = await createField();
    return as(merchant.cookie)('DELETE', storePath(`/metafield-definitions/${String(body.id)}`));
  },
  updateProductMetafields: async () => setFields(`/products/${await createdProduct('id')}`),
  updateVariantMetafields: async () => setFields(`/variants/${await createdProduct('variant')}`),
  updateCollectionMetafields: async () => {
    const body = { title: `Audited ${randomUUID()}` };
    const { body: collection } = await as(merchant.cookie)('POST', storePath('/collections'), body);
    return setFields(`/collections/${String(collection.id)}`);
  },
  updateCustomerMetafields: async () => {
    const body = { email: `${randomUUID()}@example.com` };
    const { body: customer } = await as(merchant.cookie)('POST', storePath('/customers'), body);
    return setFields(`/customers/${String(customer.id)}`);
  },
  updateOrderMetafields: async () => setFields(`/orders/${await auditedOrder({ paid: true })}`),
  moderateReview: async () =>
    as(merchant.cookie)('PATCH', await reviewPath(), { status: 'published' }),
  deleteReview: async () => as(merchant.cookie)('DELETE', await reviewPath()),
  createDeliveryOption: () => createPickup(),
  updateDeliveryOption: async () =>
    as(merchant.cookie)('PATCH', await pickupPath(), { isActive: false }),
  deleteDeliveryOption: async () => as(merchant.cookie)('DELETE', await pickupPath()),
  createDraftOrder: () => createDraft(),
  replaceDraftOrder: async () => {
    const { body } = await createDraft();
    return harness.call('PUT', storePath(`/draft-orders/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: DRAFT,
    });
  },
  deleteDraftOrder: async () => {
    const { body } = await createDraft();
    return as(merchant.cookie)('DELETE', storePath(`/draft-orders/${String(body.id)}`));
  },
  sendDraftOrder: () => actOnDraft('send', {}),
  completeDraftOrder: () => actOnDraft('complete', { paid: true, paymentName: 'Cash' }),
  createDiscount: () => createCode('AUDIT-1'),
  updateDiscount: async () => {
    const { body } = await createCode('AUDIT-2');
    return harness.call('PATCH', storePath(`/discounts/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { enabled: false },
    });
  },
  deleteDiscount: async () => {
    const { body } = await createCode('AUDIT-3');
    return harness.call('DELETE', storePath(`/discounts/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
    });
  },
  createDiscountCodes: async () => (await createCodes()).reply,
  withdrawDiscountCodes: async () => as(merchant.cookie)('DELETE', (await createCodes()).path),
  createRole: async () => (await createOwnRole('Audited 1')).reply,
  updateRole: async () =>
    as(merchant.cookie)('PATCH', (await createOwnRole('Audited 2')).path, { name: 'Audited 3' }),
  deleteRole: async () => as(merchant.cookie)('DELETE', (await createOwnRole('Audited 4')).path),
  createPaymentProvider: async () => (await createPaymentMethod('cash_on_delivery')).reply,
  updatePaymentProvider: async () =>
    as(merchant.cookie)('PATCH', (await createPaymentMethod('bank_transfer')).path, {
      enabled: true,
    }),
  deletePaymentProvider: async () =>
    as(merchant.cookie)('DELETE', (await createPaymentMethod('zarinpal')).path),
  updateOrder: async () =>
    harness.call('PATCH', storePath(`/orders/${await auditedOrder({ paid: true })}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': '"1"' },
      body: { tags: ['audited'] },
    }),
  cancelOrder: () => actOnOrder('cancel', { reason: 'customer', restock: true, note: 'Private' }),
  archiveOrder: () => actOnOrder('archive'),
  unarchiveOrder: async () => {
    const order = await auditedOrder({ paid: true });
    await actOnOrder('archive', undefined, order);
    return actOnOrder('unarchive', undefined, order);
  },
  markOrderPaid: () => actOnOrder('mark-paid', undefined, auditedOrder({ paid: false })),
  captureOrderPayment: () => actOnOrder('capture', undefined, heldOrder()),
  voidOrderPayment: () => actOnOrder('void', undefined, heldOrder()),
  createOrderDocument: () => actOnOrder('documents/packing_slip'),
  createOrderComment: () => actOnOrder('events', { message: 'Audited' }),
  fulfillOrder: async () => {
    const { order, lineId } = await shippableOrder();
    return actOnOrder('fulfillments', { lines: [{ lineId, quantity: 1 }] }, order);
  },
  updateFulfillment: async () => {
    const { order, lineId } = await shippableOrder();
    const sent = await actOnOrder('fulfillments', { lines: [{ lineId, quantity: 1 }] }, order);
    const [fulfillment] = sent.body.fulfillments as { id: string }[];
    return as(merchant.cookie)(
      'PATCH',
      storePath(`/orders/${order}/fulfillments/${String(fulfillment?.id)}`),
      { trackingNumber: '1Z' },
    );
  },
  refundOrder: async () => {
    const order = await auditedOrder({ paid: false });
    await actOnOrder('mark-paid', undefined, order);
    const refund = { amount: { amount: 100 }, method: 'manual', reason: 'other', note: 'Private' };
    return actOnOrder('refunds', refund, order);
  },
  createSavedView: () => createSavedView(),
  deleteSavedView: async () => {
    const { body } = await createSavedView();
    return as(merchant.cookie)('DELETE', storePath(`/saved-views/${String(body.id)}`));
  },
  recordOrderDispute: () => actOnOrder('disputes', AUDITED_DISPUTE, receivedOrder()),
  updateOrderDispute: async () => {
    const order = await receivedOrder();
    const { body } = await actOnOrder('disputes', AUDITED_DISPUTE, order);
    const [dispute] = body.disputes as { id: string }[];
    return as(merchant.cookie)(
      'PATCH',
      storePath(`/orders/${order}/disputes/${String(dispute?.id)}`),
      { status: 'lost' },
    );
  },
  createPublishableKey: () => createKey(),
  deletePublishableKey: async () => {
    const { body } = await createKey();
    return as(merchant.cookie)(
      'DELETE',
      `/admin/v1/stores/${merchant.storeId}/publishable-keys/${String(body.id)}`,
    );
  },
  createApiToken: () => createApiToken(),
  updateApiToken: () => actOnApiToken('PATCH', '', { name: 'Audited' }),
  rotateApiToken: () => actOnApiToken('POST', '/rotate', { overlapHours: 0 }),
  revokeApiToken: () => actOnApiToken('DELETE', ''),
  createWebhook: () => createWebhook(),
  updateWebhook: () =>
    actOnWebhook((path) => as(merchant.cookie)('PATCH', path, { name: 'Audited ledger' })),
  rotateWebhookSecret: () =>
    actOnWebhook((path) => as(merchant.cookie)('POST', `${path}/rotate-secret`)),
  deleteWebhook: () => actOnWebhook((path) => as(merchant.cookie)('DELETE', path)),
  testWebhook: () => actOnWebhook((path) => as(merchant.cookie)('POST', `${path}/test`)),
  replayWebhookDelivery: () =>
    actOnWebhook(async (path) => {
      const { body } = await as(merchant.cookie)('POST', `${path}/test`);
      return as(merchant.cookie)('POST', `${path}/deliveries/${String(body.id)}/replay`);
    }),
  updatePartner: () => becomePartner(),
  createApp: () => createApp(),
  updateApp: () => actOnApp('PATCH', '', { name: 'Audited app 2' }),
  rotateAppSecret: () => actOnApp('POST', '/rotate-secret', {}),
  deleteApp: () => actOnApp('DELETE', ''),
  submitAppListing: async () => (await submittedListing()).reply,
  withdrawAppListing: async () => as(merchant.cookie)('DELETE', (await submittedListing()).path),
  authorizeApp: async () => {
    const made = await createApp();
    return authorizeApp((made.body.app as { id: string }).id);
  },
  uninstallApp: async () =>
    as(merchant.cookie)('DELETE', storePath(`/app-installations/${await installedApp()}`)),
  updateAppExtensions: async () =>
    as(merchant.cookie)('PUT', storePath(`/app-installations/${await installedApp()}/extensions`), {
      active: [],
    }),
  acceptAgreements: async () => {
    const { body } = await harness.call('GET', '/admin/v1/me', { cookie: merchant.cookie });
    const [agreement] = body.agreements as object[];
    return as(merchant.cookie)('POST', '/admin/v1/agreements', { agreements: [agreement] });
  },
  updateOrganization: () =>
    as(merchant.cookie)('PATCH', `/admin/v1/organizations/${merchant.organizationId}`, {
      name: 'Audited Lamps Ltd',
    }),
  createStore: () =>
    as(merchant.cookie)('POST', `/admin/v1/organizations/${merchant.organizationId}/stores`, {
      name: 'Second shop',
      handle: `second-${randomUUID().slice(0, 8)}`,
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'de',
    }),
  updateStore: () =>
    as(merchant.cookie)('PATCH', `/admin/v1/stores/${merchant.storeId}`, { name: 'Renamed' }),
  updateGeneralSettings: () => changeSettings('general', { legalName: 'Audited Lamps GmbH' }),
  updateCheckoutSettings: () => changeSettings('checkout', { termsRequired: true }),
  updateTrackingSettings: () => changeSettings('tracking', { consent: 'everywhere' }),
  updateProductFeed: () =>
    as(merchant.cookie)('PUT', storePath('/product-feeds/google'), { enabled: true }),
  updateStorefrontSettings: () => changeSettings('storefront', { homeTitle: 'Lamps' }),
  closeStore: async () => {
    const closed = await as(merchant.cookie)('POST', storePath('/close'), {
      confirmation: merchant.handle,
    });
    await as(merchant.cookie)('POST', storePath('/reopen'));
    return closed;
  },
  reopenStore: async () => {
    await as(merchant.cookie)('POST', storePath('/close'), { confirmation: merchant.handle });
    return as(merchant.cookie)('POST', storePath('/reopen'));
  },
  launchStore: async () => {
    // A store that was launched before answers as it is: getting one ready is another test's.
    await system.query('update platform.stores set launched_at = now() where id = $1', [
      merchant.storeUuid,
    ]);
    return as(merchant.cookie)('POST', storePath('/launch'));
  },
  addSampleData: async () => {
    await as(merchant.cookie)('DELETE', storePath('/sample-data'));
    return as(merchant.cookie)('POST', storePath('/sample-data'));
  },
  removeSampleData: () => as(merchant.cookie)('DELETE', storePath('/sample-data')),
  updateNotificationSettings: () => changeSettings('notifications', { senderName: 'The lamps' }),
  replaceEmailTemplate: async () => {
    const path = storePath('/notifications/templates/order_confirmation/locales/en');
    const read = await as(merchant.cookie)('GET', path);
    return harness.call('PUT', path, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(read.body.version)}"` },
      body: { subject: 'Thanks', title: 'Thanks', body: 'For {{order_name}}.' },
    });
  },
  restoreEmailTemplate: () =>
    as(merchant.cookie)(
      'DELETE',
      storePath('/notifications/templates/order_confirmation/locales/en'),
    ),
  createCustomerComment: async () => {
    const { body } = await createAuditedCustomer();
    const path = customersPath(`/${String(body.id)}/events`);
    return as(merchant.cookie)('POST', path, { message: 'Called about the order' });
  },
  exportCustomerData: async () => {
    const { body } = await createAuditedCustomer();
    return as(merchant.cookie)('POST', customersPath(`/${String(body.id)}/actions/export-data`));
  },
  eraseCustomer: async () => {
    const { body } = await createAuditedCustomer();
    return as(merchant.cookie)('POST', customersPath(`/${String(body.id)}/actions/erase`));
  },
  createSegment: () => createAuditedSegment(),
  updateSegment: async () => {
    const { body } = await createAuditedSegment();
    return harness.call('PATCH', storePath(`/segments/${String(body.id)}`), {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(body.version)}"` },
      body: { name: `Renamed ${randomUUID()}` },
    });
  },
  deleteSegment: async () => {
    const { body } = await createAuditedSegment();
    return as(merchant.cookie)('DELETE', storePath(`/segments/${String(body.id)}`));
  },
  setSenderAddress: () =>
    as(merchant.cookie)('PUT', storePath('/sender-address'), { address: 'hello@lamps.example' }),
  checkSenderAddress: async () => {
    await as(merchant.cookie)('PUT', storePath('/sender-address'), { address: 'a@lamps.example' });
    return as(merchant.cookie)('POST', storePath('/sender-address/actions/check'));
  },
  removeSenderAddress: async () => {
    await as(merchant.cookie)('PUT', storePath('/sender-address'), { address: 'a@lamps.example' });
    return as(merchant.cookie)('DELETE', storePath('/sender-address'));
  },
  updateNotificationPreferences: () =>
    as(merchant.cookie)('PUT', storePath('/notifications/preferences'), { newOrder: false }),
  sendTestNotification: () =>
    as(merchant.cookie)('POST', storePath('/notifications/templates/order_confirmation/test')),
  updateCustomerAccountsSettings: () => changeSettings('customer-accounts', { enabled: false }),
  updateMember: async () => {
    const person = await harness.staff(merchant, 'analyst', 'promoted');
    return as(merchant.cookie)(
      'PATCH',
      `/admin/v1/stores/${merchant.storeId}/members/${person.userId}`,
      { roleId: await roleId('admin') },
    );
  },
  removeMember: async () => {
    const person = await harness.staff(merchant, 'analyst', 'removed');
    return as(merchant.cookie)(
      'DELETE',
      `/admin/v1/stores/${merchant.storeId}/members/${person.userId}`,
    );
  },
  createInvitation: async () =>
    as(merchant.cookie)('POST', `/admin/v1/stores/${merchant.storeId}/invitations`, {
      email: `invited-${randomUUID()}@example.com`,
      roleId: await roleId('designer'),
    }),
  resendInvitation: async () =>
    as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/invitations/${await invitation()}/resend`,
    ),
  revokeInvitation: async () =>
    as(merchant.cookie)(
      'DELETE',
      `/admin/v1/stores/${merchant.storeId}/invitations/${await invitation()}`,
    ),
  createMediaUpload: () =>
    as(merchant.cookie)('POST', `/admin/v1/stores/${merchant.storeId}/media/uploads`, {
      filename: 'lamp.png',
      contentType: 'image/png',
      byteSize: 1_000,
    }),
  completeMediaUpload: async () =>
    as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/media/${(await mediaSlot()).id}/complete`,
    ),
  updateMedia: async () => {
    const slot = await mediaSlot();
    return harness.call('PATCH', `/admin/v1/stores/${merchant.storeId}/media/${slot.id}`, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(slot.version)}"` },
      body: { alt: 'A desk lamp' },
    });
  },
  createProduct: () =>
    as(merchant.cookie)('POST', `/admin/v1/stores/${merchant.storeId}/products`, {
      title: 'Desk lamp',
    }),
  updateProduct: async () => {
    const created = await product();
    return harness.call('PATCH', `/admin/v1/stores/${merchant.storeId}/products/${created.id}`, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(created.version)}"` },
      body: { status: 'active' },
    });
  },
  adjustInventory: async () => {
    const created = await as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/products`,
      { title: 'Counted lamp' },
    );
    const [variant] = created.body.variants as { id: string }[];
    return as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/inventory/adjustments`,
      {
        reason: 'received',
        changes: [{ variantId: variant?.id, onHand: 4 }],
      },
    );
  },
  deleteProduct: async () => {
    const created = await product();
    return harness.call('DELETE', `/admin/v1/stores/${merchant.storeId}/products/${created.id}`, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(created.version)}"` },
    });
  },
  duplicateProduct: async () =>
    as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/products/${(await product()).id}/duplicate`,
      {},
    ),
  createCollection: () =>
    as(merchant.cookie)('POST', `/admin/v1/stores/${merchant.storeId}/collections`, {
      title: 'Desk lamps',
    }),
  updateCollection: async () => {
    const created = await collection();
    return harness.call('PATCH', `/admin/v1/stores/${merchant.storeId}/collections/${created.id}`, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(created.version)}"` },
      body: { published: true },
    });
  },
  deleteCollection: async () => {
    const created = await collection();
    return harness.call(
      'DELETE',
      `/admin/v1/stores/${merchant.storeId}/collections/${created.id}`,
      { cookie: merchant.cookie, headers: { 'if-match': `"${String(created.version)}"` } },
    );
  },
  setCollectionProducts: async () => {
    const created = await collection();
    return harness.call(
      'PUT',
      `/admin/v1/stores/${merchant.storeId}/collections/${created.id}/products`,
      {
        cookie: merchant.cookie,
        headers: { 'if-match': `"${String(created.version)}"` },
        body: { productIds: [(await product()).id] },
      },
    );
  },
  createBulkJob: () =>
    harness.call('POST', `/admin/v1/stores/${merchant.storeId}/bulk-jobs`, {
      cookie: merchant.cookie,
      headers: { 'idempotency-key': randomUUID() },
      body: { kind: 'product_export', filters: {} },
    }),
  startBulkJob: async () => {
    const job = await bulkJob('product_import');
    return as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/bulk-jobs/${job.id}/start`,
    );
  },
  cancelBulkJob: async () => {
    const job = await bulkJob('product_import');
    return as(merchant.cookie)(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/bulk-jobs/${job.id}/cancel`,
    );
  },
  deleteMedia: async () => {
    const slot = await mediaSlot();
    return harness.call('DELETE', `/admin/v1/stores/${merchant.storeId}/media/${slot.id}`, {
      cookie: merchant.cookie,
      headers: { 'if-match': `"${String(slot.version)}"` },
    });
  },
};

interface Entry {
  readonly action: string;
  readonly actor_type: string;
  readonly actor_id: string | null;
  readonly store_id: string | null;
  readonly ip: string | null;
}

async function entriesOf(route: RouteContract, requestId: string): Promise<Entry[]> {
  const table = storeScopeOf(route) === 'store-path' ? 'tenant.audit_logs' : 'platform.audit_logs';
  const { rows } = await system.query<Entry>(
    `select action, actor_type, actor_id, store_id, host(ip) as ip from ${table} where request_id = $1`,
    [requestId],
  );
  return rows;
}

const exercised = new Set<string>();

describe('the audit log of the Admin API (security §12)', () => {
  it('has audited routes', () => {
    expect(AUDITED.length).toBeGreaterThan(0);
  });

  it.each(AUDITED.map((route) => [route.operationId, route] as const))(
    '%s records its action, by whom and from where, in the transaction of the change',
    async (operationId, route) => {
      const scenario = SCENARIOS[operationId];
      if (scenario === undefined) throw new Error(`${operationId} has no audit scenario`);

      const reply = await scenario();

      expect(reply.status, reply.text).toBe(route.successStatus);
      const userId = decodeTypeId('usr', merchant.userId);
      expect(await entriesOf(route, reply.requestId)).toEqual([
        expect.objectContaining({
          action: route.audit,
          actor_type: 'user',
          actor_id: userId.ok ? userId.value : null,
          ip: '127.0.0.1',
        }),
      ]);
      exercised.add(operationId);
    },
  );

  it('called every audited route (completeness gate)', () => {
    expect([...exercised].sort()).toEqual(AUDITED.map(({ operationId }) => operationId).sort());
    expect(Object.keys(SCENARIOS).sort()).toEqual([...exercised].sort());
  });

  it('records nothing for a change that failed', async () => {
    const reply = await as(merchant.cookie)('PATCH', `/admin/v1/stores/${merchant.storeId}`, {
      timezone: 'Mars/Olympus',
    });
    const route = AUDITED.find(({ operationId }) => operationId === 'updateStore');

    expect(reply.status).toBe(422);
    expect(route === undefined ? [] : await entriesOf(route, reply.requestId)).toEqual([]);
  });

  it('records the acceptance of an invitation in the platform log, with the store', async () => {
    const before = systemClock.now();
    const person = await harness.staff(merchant, 'designer', 'accepting');
    const userId = decodeTypeId('usr', person.userId);

    const { rows } = await system.query<{ actor_id: string; store_id: string }>(
      `select actor_id, store_id from platform.audit_logs
        where action = 'invitation.accepted' and occurred_at >= $1`,
      [before],
    );
    expect(rows).toContainEqual({
      actor_id: userId.ok ? userId.value : null,
      store_id: merchant.storeUuid,
    });
  });
});

// A merchant with stores, set up through the Auth and Admin APIs rather than the admin's screens:
// the storefront's tests need stores, not the journeys that make them (those are J1's). Requests
// carry what the API asks of the admin (API design §4): its origin, `X-Requested-With`, and the
// session cookie, sent by hand since the cookie is `Secure` and the API is plain HTTP locally.
import { randomUUID } from 'node:crypto';

import { emailedLink } from './mail.ts';
import { RATE_LIMIT_PATIENCE, waitForRateLimit } from './rate-limit.ts';
import { ADMIN_URL, API_URL } from './urls.ts';

/** The password of every account these tests make. */
export const PASSWORD = 'lamps and candles 2026';

interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly headers: Headers;
}

async function call(
  method: string,
  path: string,
  {
    body,
    cookie,
    headers = {},
  }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  const send = () =>
    fetch(`${API_URL}${path}`, {
      method,
      headers: {
        origin: ADMIN_URL,
        'x-requested-with': 'e2e',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(cookie === undefined ? {} : { cookie }),
        ...headers,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  // The Auth API takes 5 sign-ins a minute per IP and action (API design §8), and the specs of
  // both viewports share one IP: a `429` waits as long as `Retry-After` says, then sends again.
  let response = await send();
  let waited = 0;
  while (response.status === 429 && waited < RATE_LIMIT_PATIENCE) {
    await response.body?.cancel();
    waited += await waitForRateLimit(response.headers.get('retry-after'));
    response = await send();
  }
  const text = await response.text();
  const parsed = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
  if (response.status >= 400) {
    throw new Error(`${method} ${path} answered ${String(response.status)}: ${text}`);
  }
  return { status: response.status, body: parsed, headers: response.headers };
}

export interface Merchant {
  readonly cookie: string;
  readonly organizationId: string;
}

/** A new account with a verified address, signed in: one sign-up and one sign-in. */
export async function signedUpMerchant(email: string): Promise<Merchant> {
  await call('POST', '/auth/v1/signup', {
    body: { email, password: PASSWORD, name: 'Grace Hopper' },
  });
  const link = await emailedLink(email, '/verify-email');
  const token = new URL(link).hash.replace(/^#token=/, '');
  await call('POST', '/auth/v1/verify-email', { body: { token: decodeURIComponent(token) } });
  const signedIn = await call('POST', '/auth/v1/login', { body: { email, password: PASSWORD } });
  const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  // The legal documents, which the admin would ask for before everything else (J1 accepts them).
  const me = await call('GET', '/admin/v1/me', { cookie });
  const { agreements } = me.body;
  await call('POST', '/admin/v1/agreements', { cookie, body: { agreements } });
  const organizations = await call('GET', '/admin/v1/organizations', { cookie });
  const [organization] = organizations.body.data as { id: string }[];
  if (organization === undefined) throw new Error('The new account has no organization');
  return { cookie, organizationId: organization.id };
}

/** A call of the Admin API as the merchant; `version` for a change of something versioned. */
export async function merchantCall(
  merchant: Merchant,
  method: string,
  path: string,
  body?: object,
  version?: number,
): Promise<Record<string, unknown>> {
  const reply = await call(method, path, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': `"${String(version)}"` } }),
  });
  return reply.body;
}

export interface CreatedStore {
  readonly id: string;
  readonly handle: string;
}

/** A store, provisioned with the default theme published. */
export async function createStore(
  merchant: Merchant,
  store: {
    readonly name: string;
    readonly handle: string;
    readonly defaultLocale: string;
    /** Germany unless given, with the currency. */
    readonly countryCode?: string;
    readonly currencyCode?: string;
  },
): Promise<CreatedStore> {
  const created = await call('POST', `/admin/v1/organizations/${merchant.organizationId}/stores`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body: { countryCode: 'DE', currencyCode: 'EUR', timezone: 'Europe/Berlin', ...store },
  });
  return { id: String(created.body.id), handle: store.handle };
}

/** The address of the store's published theme in the Admin API. */
async function publishedTheme(merchant: Merchant, storeId: string): Promise<string> {
  const base = `/admin/v1/stores/${storeId}/themes`;
  const themes = await call('GET', base, { cookie: merchant.cookie });
  const published = (themes.body.data as { id: string; role: string }[]).find(
    ({ role }) => role === 'published',
  );
  if (published === undefined) throw new Error(`Store ${storeId} has no published theme`);
  return `${base}/${published.id}`;
}

async function publish(merchant: Merchant, theme: string): Promise<void> {
  await call('POST', `${theme}/publish`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
  });
}

/** Replaces a template of the store's published theme and publishes it. */
export async function publishTemplate(
  merchant: Merchant,
  storeId: string,
  key: string,
  document: unknown,
): Promise<void> {
  const theme = await publishedTheme(merchant, storeId);
  const path = `${theme}/templates/${key}`;
  const current = await call('GET', path, { cookie: merchant.cookie });
  await call('PUT', path, {
    cookie: merchant.cookie,
    headers: { 'if-match': current.headers.get('etag') ?? '' },
    body: { document },
  });
  await publish(merchant, theme);
}

/** Replaces the settings of the store's published theme and publishes them. */
export async function publishThemeSettings(
  merchant: Merchant,
  storeId: string,
  settings: Readonly<Record<string, unknown>>,
): Promise<void> {
  const theme = await publishedTheme(merchant, storeId);
  const current = await call('GET', `${theme}/settings`, { cookie: merchant.cookie });
  await call('PUT', `${theme}/settings`, {
    cookie: merchant.cookie,
    headers: { 'if-match': current.headers.get('etag') ?? '' },
    body: { settings },
  });
  await publish(merchant, theme);
}

/** Restores the oldest revision of the store's published theme and publishes it. */
export async function publishFirstRevision(merchant: Merchant, storeId: string): Promise<void> {
  const theme = await publishedTheme(merchant, storeId);
  const revisions = await call('GET', `${theme}/revisions`, { cookie: merchant.cookie });
  const first = (revisions.body.data as { id: string }[]).at(-1);
  if (first === undefined) throw new Error(`Store ${storeId} has published nothing`);
  await call('POST', `${theme}/revisions/${first.id}/restore`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
  });
  await publish(merchant, theme);
}

export interface CreatedProduct {
  readonly id: string;
  readonly handle: string;
  /** Variant identifiers by their option values joined with ` / `. */
  readonly variants: Readonly<Record<string, string>>;
}

/**
 * An active product in sizes S, M and L and colours Red and Blue: every variant for sale but
 * L / Blue, which is tracked with no stock (sold out), and M / Red is not offered at all.
 */
export async function createVariantProduct(
  merchant: Merchant,
  storeId: string,
  title: string,
): Promise<CreatedProduct> {
  const sizes = ['S', 'M', 'L'];
  const colors = ['Red', 'Blue'];
  const variants = sizes
    .flatMap((size) => colors.map((color) => [size, color]))
    .filter(([size, color]) => !(size === 'M' && color === 'Red'))
    .map(([size, color]) => ({
      optionValues: [size, color],
      price: { amount: size === 'L' ? 3_400 : 2_900 },
      inventoryTracked: size === 'L' && color === 'Blue',
      inventoryPolicy: 'deny',
    }));
  const created = await call('POST', `/admin/v1/stores/${storeId}/products`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body: {
      title,
      status: 'active',
      descriptionHtml: '<p>Folded by hand from washi paper.</p>',
      options: [
        { name: 'Size', values: sizes },
        { name: 'Color', values: colors },
      ],
      variants,
    },
  });
  const body = created.body as {
    id: string;
    handle: string;
    variants: { id: string; optionValues: string[] }[];
  };
  return {
    id: body.id,
    handle: body.handle,
    variants: Object.fromEntries(body.variants.map((v) => [v.optionValues.join(' / '), v.id])),
  };
}

export interface SimpleProduct {
  readonly title: string;
  /** Derived from the title when omitted. */
  readonly handle?: string;
  readonly vendor: string;
  readonly productType: string;
  readonly tags: readonly string[];
  /** In minor units of the store's currency. */
  readonly price: number;
  /** One option and its values, each a variant at `price`. */
  readonly option?: { readonly name: string; readonly values: readonly string[] };
  /** Ready images of the store's library, the first featured. */
  readonly media?: readonly string[];
}

/** An active product, for sale without stock tracking. */
export async function createProduct(
  merchant: Merchant,
  storeId: string,
  product: SimpleProduct,
): Promise<CreatedProduct> {
  const { option, price, ...fields } = product;
  const variant = { price: { amount: price }, inventoryTracked: false };
  const created = await call('POST', `/admin/v1/stores/${storeId}/products`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body: {
      ...fields,
      status: 'active',
      ...(option === undefined
        ? { variants: [variant] }
        : {
            options: [{ name: option.name, values: option.values }],
            variants: option.values.map((value) => ({ ...variant, optionValues: [value] })),
          }),
    },
  });
  const body = created.body as {
    id: string;
    handle: string;
    variants: { id: string; optionValues: string[] }[];
  };
  return {
    id: body.id,
    handle: body.handle,
    variants: Object.fromEntries(body.variants.map((v) => [v.optionValues.join(' / '), v.id])),
  };
}

/** A published manual collection of these products, in their order. */
export async function createCollection(
  merchant: Merchant,
  storeId: string,
  title: string,
  productIds: readonly string[],
): Promise<{ readonly id: string; readonly handle: string }> {
  const base = `/admin/v1/stores/${storeId}/collections`;
  const created = await call('POST', base, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body: { title, published: true },
  });
  const { id, handle, version } = created.body as { id: string; handle: string; version: number };
  await call('PUT', `${base}/${id}/products`, {
    cookie: merchant.cookie,
    headers: { 'if-match': `"${String(version)}"` },
    body: { productIds },
  });
  return { id, handle };
}

/**
 * A PNG in the store's media library, uploaded as the admin does (P2.1.1): a slot, the file put
 * straight to storage, the confirmation, and the wait for the worker's inspection.
 */
export async function uploadImage(
  merchant: Merchant,
  storeId: string,
  bytes: Buffer,
  filename: string,
): Promise<string> {
  const base = `/admin/v1/stores/${storeId}/media`;
  const slot = await call('POST', `${base}/uploads`, {
    cookie: merchant.cookie,
    body: { filename, contentType: 'image/png', byteSize: bytes.length },
  });
  const { media, upload } = slot.body as {
    media: { id: string };
    upload: { url: string; method: string; headers: Record<string, string> };
  };
  const put = await fetch(upload.url, {
    method: upload.method,
    headers: upload.headers,
    body: new Uint8Array(bytes),
  });
  if (!put.ok) throw new Error(`The upload answered ${String(put.status)}: ${await put.text()}`);
  await call('POST', `${base}/${media.id}/complete`, { cookie: merchant.cookie });
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const current = await call('GET', `${base}/${media.id}`, { cookie: merchant.cookie });
    const status = String(current.body.status);
    if (status === 'ready') return media.id;
    if (status === 'failed') throw new Error(`Media ${media.id} failed inspection`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`Media ${media.id} was not inspected within 30 seconds`);
}

/** Sets the price of every variant of a product, as the product editor saves it. */
export async function changePrice(
  merchant: Merchant,
  storeId: string,
  productId: string,
  amount: number,
): Promise<void> {
  const path = `/admin/v1/stores/${storeId}/products/${productId}`;
  const current = await call('GET', path, { cookie: merchant.cookie });
  const { version, variants } = current.body as { version: number; variants: { id: string }[] };
  await call('PATCH', path, {
    cookie: merchant.cookie,
    headers: { 'if-match': `"${String(version)}"` },
    body: { variants: variants.map(({ id }) => ({ id, price: { amount } })) },
  });
}

/** A request to the store's Admin API, with what the answer to it says. */
export async function admin(
  { cookie }: Merchant,
  storeId: string,
  method: string,
  path: string,
  body: unknown,
  version?: number,
): Promise<Record<string, unknown>> {
  const answer = await call(method, `/admin/v1/stores/${storeId}${path}`, {
    cookie,
    headers: {
      'idempotency-key': randomUUID(),
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
    body,
  });
  return answer.body;
}

/** What a store in Iran needs to sell: shipping, tax, the test gateway and cash on delivery. */
export async function openForBusiness(merchant: Merchant, storeId: string): Promise<void> {
  const zone = await admin(merchant, storeId, 'POST', '/shipping/zones', {
    name: 'Iran',
    countries: [{ countryCode: 'IR' }],
  });
  const rates = `/shipping/zones/${String(zone.id)}/rates`;
  for (const [name, amount] of [
    ['Post', 50_000_00],
    ['Courier', 120_000_00],
  ] as const) {
    await admin(merchant, storeId, 'POST', rates, { name, kind: 'flat', price: { amount } });
  }
  await admin(merchant, storeId, 'POST', '/taxes/rates', {
    countryCode: 'IR',
    name: 'VAT',
    rate: '0.10',
  });
  await admin(merchant, storeId, 'POST', '/payments/providers', {
    provider: 'zarinpal',
    mode: 'test',
    displayName: 'Pay online',
    credentials: { merchantId: randomUUID() },
    enabled: true,
  });
  await admin(merchant, storeId, 'POST', '/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash on delivery',
    instructions: 'Have the exact amount ready.',
    enabled: true,
  });
}

/** A store where shoppers check out through the Storefront API with a key, and pay on delivery. */
export interface KeyedStore {
  readonly key: string;
  readonly methodId: string;
  readonly variantId: string;
  readonly rateCode: string;
}

/** What a German store needs for that, with one product and so many of it. */
export async function openWithKey(
  merchant: Merchant,
  storeId: string,
  onHand: number,
): Promise<KeyedStore> {
  const zone = await admin(merchant, storeId, 'POST', '/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  await admin(merchant, storeId, 'POST', `/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 490 },
  });
  const method = await admin(merchant, storeId, 'POST', '/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash on delivery',
    instructions: '',
    enabled: true,
  });
  const { key } = await admin(merchant, storeId, 'POST', '/publishable-keys', { name: 'Load' });
  const product = await createProduct(merchant, storeId, {
    title: 'Limited lamp',
    vendor: 'Load',
    productType: 'Lamp',
    tags: [],
    price: 1_500,
  });
  await limitStock(merchant, storeId, product, onHand);
  const variantId = String(Object.values(product.variants)[0]);
  const shopper = { 'x-publishable-key': String(key) };
  const cart = await call('POST', '/storefront/v1/carts', {
    headers: shopper,
    body: { lines: [{ variantId, quantity: 1 }] },
  });
  const path = `/storefront/v1/carts/${String(cart.body.id)}`;
  const headers = { ...shopper, 'x-cart-token': String(cart.body.token) };
  await call('PATCH', path, {
    headers,
    body: {
      shippingAddress: {
        address1: 'Hauptstr. 1',
        city: 'Berlin',
        postalCode: '10115',
        countryCode: 'DE',
      },
    },
  });
  const rates = await call('GET', `${path}/shipping-rates`, { headers });
  const [option] = rates.body.rates as { code: string }[];
  if (option === undefined) throw new Error('The store ships nowhere');
  return { key: String(key), methodId: String(method.id), variantId, rateCode: option.code };
}

/** What a store holds and has promised of a variant. */
export async function stockOf(
  merchant: Merchant,
  storeId: string,
  variantId: string,
): Promise<{ readonly onHand: number; readonly committed: number; readonly reserved: number }> {
  const { body } = await call('GET', `/admin/v1/stores/${storeId}/inventory/levels`, {
    cookie: merchant.cookie,
  });
  const level = (
    body.data as { variantId: string; onHand: number; committed: number; reserved: number }[]
  ).find((entry) => entry.variantId === variantId);
  if (level === undefined) throw new Error(`No stock of ${variantId}`);
  return level;
}

/** A code that takes a tenth off the whole order. */
export async function createDiscountCode(
  merchant: Merchant,
  storeId: string,
  code: string,
): Promise<void> {
  const value = { kind: 'percentage', percentageBps: 1_000 };
  await admin(merchant, storeId, 'POST', '/discounts', { code, value });
}

/** Counts the stock of a product's one variant, which then stops selling at zero. */
export async function limitStock(
  merchant: Merchant,
  storeId: string,
  product: CreatedProduct,
  onHand: number,
): Promise<void> {
  const path = `/admin/v1/stores/${storeId}/products/${product.id}`;
  const current = await call('GET', path, { cookie: merchant.cookie });
  const [variantId] = Object.values(product.variants);
  await admin(
    merchant,
    storeId,
    'PATCH',
    `/products/${product.id}`,
    { variants: [{ id: variantId, inventoryTracked: true, inventoryPolicy: 'deny' }] },
    Number(current.body.version),
  );
  await admin(merchant, storeId, 'POST', '/inventory/adjustments', {
    reason: 'received',
    changes: [{ variantId, onHand }],
  });
}

// A merchant with stores, set up through the Auth and Admin APIs rather than the admin's screens:
// the storefront's tests need stores, not the journeys that make them (those are J1's). Requests
// carry what the API asks of the admin (API design §4): its origin, `X-Requested-With`, and the
// session cookie, sent by hand since the cookie is `Secure` and the API is plain HTTP locally.
import { randomUUID } from 'node:crypto';

import { emailedLink } from './mail.ts';
import { ADMIN_URL, API_URL } from './urls.ts';

const PASSWORD = 'lamps and candles 2026';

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
  const response = await fetch(`${API_URL}${path}`, {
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
  const organizations = await call('GET', '/admin/v1/organizations', { cookie });
  const [organization] = organizations.body.data as { id: string }[];
  if (organization === undefined) throw new Error('The new account has no organization');
  return { cookie, organizationId: organization.id };
}

export interface CreatedStore {
  readonly id: string;
  readonly handle: string;
}

/** A store, provisioned with the default theme published. */
export async function createStore(
  merchant: Merchant,
  store: { readonly name: string; readonly handle: string; readonly defaultLocale: string },
): Promise<CreatedStore> {
  const created = await call('POST', `/admin/v1/organizations/${merchant.organizationId}/stores`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
    body: { ...store, countryCode: 'DE', currencyCode: 'EUR', timezone: 'Europe/Berlin' },
  });
  return { id: String(created.body.id), handle: store.handle };
}

/** Replaces a template of the store's published theme and publishes it. */
export async function publishTemplate(
  merchant: Merchant,
  storeId: string,
  key: string,
  document: unknown,
): Promise<void> {
  const base = `/admin/v1/stores/${storeId}/themes`;
  const themes = await call('GET', base, { cookie: merchant.cookie });
  const published = (themes.body.data as { id: string; role: string }[]).find(
    ({ role }) => role === 'published',
  );
  if (published === undefined) throw new Error(`Store ${storeId} has no published theme`);
  const path = `${base}/${published.id}/templates/${key}`;
  const current = await call('GET', path, { cookie: merchant.cookie });
  await call('PUT', path, {
    cookie: merchant.cookie,
    headers: { 'if-match': current.headers.get('etag') ?? '' },
    body: { document },
  });
  await call('POST', `${base}/${published.id}/publish`, {
    cookie: merchant.cookie,
    headers: { 'idempotency-key': randomUUID() },
  });
}

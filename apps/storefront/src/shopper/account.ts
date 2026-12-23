// The account's endpoints on a store's own host (storefront §9, §10; security §5.2; P4.3.3 to
// P4.3.5): they read the shopper's session cookie, call the Storefront API on their behalf and
// answer whole pages (`account-pages.ts`). A form is accepted only from a page of the store itself,
// and answers with a redirect once it changed something, so that a reload repeats nothing.
import { ApiError } from '@sb/api-client';
import {
  CustomerAddressId,
  CustomerAddressInput,
  requestCustomerCode,
  updateCustomerProfile,
  verifyCustomerCode,
} from '@sb/contracts';
import type { Clock } from '@sb/core';
import { addressIssues, isAddressCountry, normalizeAddress } from '@sb/core/addresses';

import type { CustomerApi } from '../data/customer-api.ts';
import { bodyOf } from '../render/request-body.ts';
import {
  ACCOUNT,
  ADDRESSES,
  type AddressBody,
  addressesPage,
  addressPage,
  addressValues,
  codePage,
  messagePage,
  ordersPage,
  PROFILE,
  profilePage,
  SIGN_IN,
  signInPage,
} from './account-pages.ts';
import { cartCookie, cartOfCookies, clearedCartCookie } from './cart-cookie.ts';
import {
  ADDRESS_FIELD_NAMES,
  type FieldErrors,
  fieldProblem,
  type FormValues,
  type PageLook,
  pageResponse,
  type ShopperPage,
} from './page-parts.ts';
import { isSameOrigin } from './same-origin.ts';
import { clearedSessionCookie, sessionCookie, sessionOfCookies } from './session-cookie.ts';

/** What the browser posts, at most: an address with every field at its longest, in UTF-8. */
const MAX_BODY_BYTES = 16 * 1_024;

export interface AccountRequestScope {
  readonly request: Request;
  /** What follows `/account` in the address. */
  readonly path: readonly string[];
  /** The API as the holder of a session's token, or as a shopper who is not signed in. */
  readonly api: (customerToken: string | null) => CustomerApi;
  readonly look: PageLook;
  readonly clock: Clock;
  /** Whether shoppers reach stores over HTTPS. */
  readonly secure: boolean;
  readonly onFailure: (error: unknown) => void;
}

/** What a page says once a change was made, by the word its address carries. */
const DONE = {
  saved: 'storefront.account.saved',
  address: 'storefront.account.addressSaved',
  deleted: 'storefront.account.addressDeleted',
} as const;

const hasStatus = (error: unknown, ...statuses: number[]): error is ApiError =>
  error instanceof ApiError && error.status !== null && statuses.includes(error.status);

function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'private, no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

const plain = (status: number): Response =>
  new Response(null, { status, headers: { 'cache-control': 'private, no-store' } });

function page(scope: AccountRequestScope, content: ShopperPage, status = 200): Response {
  return pageResponse(scope.look, content, status);
}

const notFound = (scope: AccountRequestScope) =>
  page(scope, messagePage(scope.look, 'notFound'), 404);

function doneOf(scope: AccountRequestScope): string | null {
  const word = new URL(scope.request.url).searchParams.get('done') ?? '';
  return Object.hasOwn(DONE, word) ? scope.look.t(DONE[word as keyof typeof DONE]) : null;
}

/** Why a field was refused, in the store's language: the schema's own words are English. */
function fieldErrors(
  { look: { t } }: AccountRequestScope,
  issues: readonly { readonly path: string }[],
  values: FormValues,
): FieldErrors {
  const { countryCode = '' } = values;
  return Object.fromEntries(
    issues.map(({ path }) => [
      path,
      fieldProblem(t, path, { value: values[path] ?? '', countryCode }),
    ]),
  );
}

const issuesOf = (error: {
  readonly issues: readonly { readonly path: readonly PropertyKey[] }[];
}) => error.issues.map(({ path }) => ({ path: path.map(String).join('.') }));

// Signing in.

async function requestCode(scope: AccountRequestScope, form: FormValues): Promise<Response> {
  const { look } = scope;
  const email = form.email ?? '';
  const parsed = requestCustomerCode.body.safeParse({ email });
  if (!parsed.success) {
    const error = look.t('storefront.account.invalidEmail');
    return page(scope, signInPage(look, { email, error }), 422);
  }
  try {
    await scope.api(null).requestCustomerCode({ body: parsed.data });
  } catch (error) {
    if (!hasStatus(error, 429)) throw error;
    const message = look.t('storefront.account.tooMany');
    return page(scope, signInPage(look, { email, message }), 429);
  }
  return page(scope, codePage(look, { email: parsed.data.email }));
}

/**
 * The cart of this device becomes the shopper's, merged with the one they left on another
 * (P4.3.5). Signing in succeeds without it: the cart in the cookie stays usable as it is.
 */
async function claimedCart(scope: AccountRequestScope, session: string): Promise<string[]> {
  const { request, secure, clock } = scope;
  const held = cartOfCookies(request.headers.get('cookie'), secure);
  try {
    const cart = await scope.api(session).claimCart({
      body: { cart: held === null ? null : { id: held.cartId, token: held.token } },
    });
    const expiresAt = new Date(cart.expiresAt);
    const credential = { cartId: cart.id, token: cart.token };
    return [cartCookie(credential, { expiresAt, now: clock.now(), secure })];
  } catch (error) {
    if (!hasStatus(error, 404)) scope.onFailure(error);
    return [];
  }
}

async function verify(scope: AccountRequestScope, form: FormValues): Promise<Response> {
  const { look, clock, secure } = scope;
  const email = form.email ?? '';
  const again = (error: string, status: number) =>
    page(scope, codePage(look, { email, error }), status);
  // As a mail client may paste it: "123 456".
  const code = (form.code ?? '').replace(/[\s-]/g, '');
  const parsed = verifyCustomerCode.body.safeParse({ email, code });
  if (!parsed.success) return again(look.t('storefront.account.invalidCode'), 422);
  try {
    const session = await scope.api(null).verifyCustomerCode({ body: parsed.data });
    const expiresAt = new Date(session.expiresAt);
    return redirect(ACCOUNT, [
      sessionCookie(session.token, { expiresAt, now: clock.now(), secure }),
      ...(await claimedCart(scope, session.token)),
    ]);
  } catch (error) {
    if (hasStatus(error, 422)) return again(look.t('storefront.account.invalidCode'), 422);
    if (hasStatus(error, 429)) return again(look.t('storefront.account.tooMany'), 429);
    throw error;
  }
}

/** Forgets the shopper on this device, the cart too: the next one here may be somebody else. */
async function signOut(scope: AccountRequestScope, session: string | null): Promise<Response> {
  if (session !== null) {
    try {
      await scope.api(session).signOutCustomer();
    } catch (error) {
      // Still signed in as far as the API knows: say so, rather than leave a session behind.
      if (!hasStatus(error, 401, 403)) throw error;
    }
  }
  return redirect('/', [clearedSessionCookie(scope.secure), clearedCartCookie(scope.secure)]);
}

// Signed in.

async function saveProfile(
  scope: AccountRequestScope,
  api: CustomerApi,
  form: FormValues,
): Promise<Response> {
  const parsed = updateCustomerProfile.body.safeParse({
    firstName: form.firstName ?? '',
    lastName: form.lastName ?? '',
    phone: form.phone ?? '',
    acceptsMarketing: form.acceptsMarketing !== undefined,
  });
  if (!parsed.success) {
    const errors = fieldErrors(scope, issuesOf(parsed.error), form);
    const profile = await api.getCustomerProfile();
    return page(scope, profilePage(scope.look, profile, { values: form, errors }), 422);
  }
  await api.updateCustomerProfile({ body: parsed.data });
  return redirect(`${PROFILE}?done=saved`);
}

/** Saves the form of `address`, or of a new one. */
async function saveAddress(
  scope: AccountRequestScope,
  api: CustomerApi,
  address: AddressBody | null,
  form: FormValues,
): Promise<Response> {
  const { look } = scope;
  const parsed = CustomerAddressInput.safeParse({
    ...Object.fromEntries(ADDRESS_FIELD_NAMES.map((name) => [name, form[name] ?? ''])),
    isDefault: form.isDefault !== undefined,
  });
  // Both what any address needs and what the country's does, so that one answer names it all.
  const general = parsed.success ? [] : issuesOf(parsed.error);
  const { countryCode = '', regionCode = '', city = '', postalCode = '' } = form;
  const { address1 = '', address2 = '' } = form;
  const ofCountry = addressIssues(
    normalizeAddress({ countryCode, regionCode, city, postalCode, address1, address2 }),
  );
  const issues = [
    ...general,
    ...ofCountry.filter(({ path }) => !general.some((issue) => issue.path === path)),
  ];
  if (!parsed.success || issues.length > 0) {
    const errors = fieldErrors(scope, issues, form);
    return page(scope, addressPage(look, address, { values: form, errors }), 422);
  }
  try {
    if (address === null) {
      await api.createOwnAddress({ body: parsed.data });
    } else {
      const { isDefault, ...fields } = parsed.data;
      await api.updateOwnAddress({
        params: { addressId: address.id },
        body: { ...fields, ...(isDefault ? { isDefault } : {}) },
      });
    }
  } catch (error) {
    if (!hasStatus(error, 422)) throw error;
    // The API knows more than the form: how many addresses fit.
    const refused = (error.problem?.errors ?? []).filter(({ path }) =>
      ADDRESS_FIELD_NAMES.some((name) => name === path),
    );
    return page(
      scope,
      addressPage(look, address, {
        values: form,
        errors: fieldErrors(scope, refused, form),
        message: refused.length === 0 ? look.t('storefront.account.tooManyAddresses') : null,
      }),
      422,
    );
  }
  return redirect(`${ADDRESSES}?done=address`);
}

async function addressRoute(
  scope: AccountRequestScope,
  api: CustomerApi,
  id: string,
  form: FormValues | null,
): Promise<Response> {
  // The country chosen on the form, whose fields it then shows (CHK-003).
  const asked = new URL(scope.request.url).searchParams.get('country') ?? '';
  const chosen: FormValues = isAddressCountry(asked) ? { countryCode: asked } : {};
  if (id === 'new') {
    return form === null
      ? page(scope, addressPage(scope.look, null, { values: chosen }))
      : saveAddress(scope, api, null, form);
  }
  const { data } = CustomerAddressId.safeParse(id).success
    ? await api.listOwnAddresses()
    : { data: [] };
  const address = data.find((candidate) => candidate.id === id);
  if (address === undefined) return notFound(scope);
  if (form === null) {
    const values = { ...addressValues(address), ...chosen };
    return page(scope, addressPage(scope.look, address, { values }));
  }
  if (form.intent !== 'delete') return saveAddress(scope, api, address, form);
  await api.deleteOwnAddress({ params: { addressId: address.id } });
  return redirect(`${ADDRESSES}?done=deleted`);
}

const ORDERS_PER_PAGE = 20;

async function ownOrders(scope: AccountRequestScope, api: CustomerApi): Promise<Response> {
  const after = new URL(scope.request.url).searchParams.get('after');
  try {
    // Only a session that still lives is asked for its orders.
    const { email } = await api.getCustomerProfile();
    const orders = await api.listOwnOrders({
      query: { limit: ORDERS_PER_PAGE, ...(after === null ? {} : { cursor: after }) },
    });
    return page(scope, ordersPage(scope.look, { email, orders }));
  } catch (error) {
    // An address nobody was given: its cursor is none.
    if (after !== null && hasStatus(error, 422)) return redirect(ACCOUNT);
    throw error;
  }
}

/** The pages of a signed-in shopper; `form` is what was posted, `null` for a page asked for. */
async function signedInRoute(
  scope: AccountRequestScope,
  session: string,
  form: FormValues | null,
): Promise<Response> {
  const [section, id, ...rest] = scope.path;
  const { look } = scope;
  const api = scope.api(session);
  if (rest.length > 0) return notFound(scope);
  if (section === 'addresses' && id !== undefined) return addressRoute(scope, api, id, form);
  if (id !== undefined) return notFound(scope);
  if (section === 'profile') {
    if (form !== null) return saveProfile(scope, api, form);
    return page(scope, profilePage(look, await api.getCustomerProfile(), { done: doneOf(scope) }));
  }
  if (form !== null) return notFound(scope);
  if (section === undefined) return ownOrders(scope, api);
  if (section !== 'addresses') return notFound(scope);
  const { data } = await api.listOwnAddresses();
  return page(scope, addressesPage(look, data, doneOf(scope)));
}

async function respond(scope: AccountRequestScope, form: FormValues | null): Promise<Response> {
  const { request, secure, look } = scope;
  const session = sessionOfCookies(request.headers.get('cookie'), secure);
  const [section, ...rest] = scope.path;
  if (rest.length === 0) {
    if (section === 'sign-in') {
      if (form !== null) return requestCode(scope, form);
      return session === null ? page(scope, signInPage(look, { email: '' })) : redirect(ACCOUNT);
    }
    if (section === 'verify') return form === null ? redirect(SIGN_IN) : verify(scope, form);
    if (section === 'sign-out') {
      return form === null ? redirect(ACCOUNT) : signOut(scope, session);
    }
  }
  return session === null ? redirect(SIGN_IN) : signedInRoute(scope, session, form);
}

/**
 * The answer to an address under `/account`: a page; a redirect to signing in without a session, or
 * with one that ended; 403 for a form no page of the store shows; 503 while the API is away.
 */
export async function accountResponse(scope: AccountRequestScope): Promise<Response> {
  const { request, secure } = scope;
  let form: FormValues | null = null;
  if (request.method === 'POST') {
    if (!isSameOrigin(request.headers)) return plain(403);
    const type = request.headers.get('content-type') ?? '';
    if (!type.startsWith('application/x-www-form-urlencoded')) return plain(415);
    const sent = await bodyOf(request, MAX_BODY_BYTES);
    if (sent === null) return plain(413);
    form = Object.fromEntries(new URLSearchParams(sent));
  }
  try {
    return await respond(scope, form);
  } catch (error) {
    if (hasStatus(error, 401)) return redirect(SIGN_IN, [clearedSessionCookie(secure)]);
    // The store turned accounts off a moment ago, before this server knew.
    if (hasStatus(error, 403)) return redirect('/');
    // Deleted on another device a moment ago.
    if (hasStatus(error, 404)) return notFound(scope);
    scope.onFailure(error);
    return page(scope, messagePage(scope.look, 'failed'), 503);
  }
}

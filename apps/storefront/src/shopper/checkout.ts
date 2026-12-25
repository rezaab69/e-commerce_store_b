// The checkout and the order's page on a store's own host (storefront §10; commerce flows §4;
// P4.7.5, P4.7.6, P4.7.8). They read the cart's cookie, call the Storefront API on the shopper's
// behalf and answer whole pages (`checkout-pages.ts`). A form is accepted only from a page of the
// store itself, and answers with a redirect once it changed something. The step shown is always
// the first one that is not done, from the cart as the API has it now, so that a reload, the
// browser's back button or another tab can never pay for something the shopper has not seen.
import { ApiError } from '@sb/api-client';
import {
  CART_LINE_QUANTITY_MAX,
  CheckoutAddress,
  DISCOUNT_CODE_MAX_LENGTH,
  PAYMENT_SESSION_PARAMETER,
  PaymentProviderId,
  PaymentSessionId,
  updateCart,
} from '@sb/contracts';
import { addressIssues, normalizeAddress } from '@sb/core/addresses';

import type { CheckoutApi } from '../data/checkout-api.ts';
import type { CustomerApi } from '../data/customer-api.ts';
import { bodyOf } from '../render/request-body.ts';
import { cartOfCookies, clearedCartCookie } from './cart-cookie.ts';
import { type CartText, refusalText, shownCart } from './cart-text.ts';
import {
  type AddressGroup,
  type CartBody,
  CHECKOUT,
  CHECKOUT_RETURN,
  type CheckoutLook,
  checkoutPage,
  type CheckoutStep,
  handOffPage,
  type InformationState,
  noticePage,
  orderPage,
  pendingPage,
  type StepState,
  type SummaryState,
} from './checkout-pages.ts';
import {
  ADDRESS_FIELD_NAMES,
  type AddressParts,
  type FieldErrors,
  fieldProblem,
  type FormValues,
  pageResponse,
  type ShopperPage,
} from './page-parts.ts';
import { isSameOrigin } from './same-origin.ts';
import { sessionOfCookies } from './session-cookie.ts';

/** What the browser posts, at most: two addresses and a note at their longest, in UTF-8. */
const MAX_BODY_BYTES = 64 * 1_024;

/** How often a page that waits for a payment asks again by itself. */
const PENDING_TRIES = 30;
const PENDING_SECONDS_MAX = 10;

export interface CheckoutRequestScope {
  readonly request: Request;
  /** What follows `/checkout` in the address. */
  readonly path: readonly string[];
  /** The API as the holder of a cart's token. */
  readonly api: (cartToken: string | null) => CheckoutApi;
  /** The API as a signed-in shopper, whose own details the form starts with; `null` without. */
  readonly customer:
    | ((customerToken: string) => Pick<CustomerApi, 'getCustomerProfile' | 'listOwnAddresses'>)
    | null;
  readonly look: CheckoutLook;
  /** The store's own origin, as shoppers reach it. */
  readonly origin: string;
  /** Whether shoppers reach stores over HTTPS. */
  readonly secure: boolean;
  /** Cookies that go with the shopper to the order's page, by its token (P6.5.2). */
  readonly orderCookies?: (statusToken: string) => readonly string[];
  /** The first page of the checkout was shown for a cart (ANL-003). */
  readonly onStarted?: (cartId: string) => void;
  readonly onFailure: (error: unknown) => void;
}

/** What the page says after a payment that did not go through, by the word in its address. */
const PROBLEMS = {
  declined: 'storefront.checkout.declined',
  expired: 'storefront.checkout.expired',
  canceled: 'storefront.checkout.canceled',
  refunded: 'storefront.checkout.refunded',
} as const;

const hasStatus = (error: unknown, ...statuses: number[]): error is ApiError =>
  error instanceof ApiError && error.status !== null && statuses.includes(error.status);

const reasonOf = (error: ApiError): unknown => error.problem?.meta.reason;

function redirect(location: string, cookies: readonly string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'private, no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}

const plain = (status: number): Response =>
  new Response(null, { status, headers: { 'cache-control': 'private, no-store' } });

const page = ({ look }: { readonly look: CheckoutLook }, content: ShopperPage, status = 200) =>
  pageResponse(look, content, status);

/** The cart the shopper is checking out, and the API that may change it. */
interface Visit {
  readonly scope: CheckoutRequestScope;
  readonly api: CheckoutApi;
  readonly cart: CartBody;
}

const textOf = ({ look }: CheckoutRequestScope): CartText => ({
  formatters: look.formatters,
  t: look.t,
  previewToken: null,
  lineMax: CART_LINE_QUANTITY_MAX,
});

// What the information step asks for.

const GROUPS: readonly AddressGroup[] = ['shipping', 'billing'];
const ADDRESS_NAMES = ADDRESS_FIELD_NAMES.filter((name) => name !== 'phone');

const groupValues = (group: AddressGroup, address: AddressParts): FormValues =>
  Object.fromEntries(
    ADDRESS_NAMES.map((name) => [`${group}.${name}`, name in address ? address[name] : '']),
  );

/** The form of what the cart holds. */
function valuesOf(cart: CartBody): FormValues {
  return {
    email: cart.email ?? '',
    phone: cart.phone,
    ...(cart.marketingOptIn ? { marketing: 'on' } : {}),
    note: cart.note ?? '',
    ...(cart.shippingAddress === null ? {} : groupValues('shipping', cart.shippingAddress)),
    ...(cart.billingAddress === null
      ? { billingSame: 'on' }
      : groupValues('billing', cart.billingAddress)),
  };
}

function addressOf(form: FormValues, group: AddressGroup, rules: CheckoutLook['rules']) {
  const value = (name: string) => form[`${group}.${name}`] ?? '';
  const parts = Object.fromEntries(ADDRESS_NAMES.map((name) => [name, value(name)]));
  return normalizeAddress({
    ...parts,
    address1: value('address1'),
    address2: value('address2'),
    city: value('city'),
    regionCode: value('regionCode'),
    postalCode: value('postalCode'),
    countryCode: value('countryCode'),
    lastName: value('lastName').trim(),
    company: rules.company === 'hidden' ? '' : value('company').trim(),
  });
}

/** What the API is told, or what is wrong with the form: everything at once. */
function readInformation(
  { look }: CheckoutRequestScope,
  cart: CartBody,
  form: FormValues,
):
  | {
      readonly ok: true;
      readonly body: NonNullable<Parameters<CheckoutApi['updateCart']>[0]>['body'];
    }
  | { readonly ok: false; readonly errors: FieldErrors } {
  const { rules, t } = look;
  const errors: Record<string, string> = {};
  const refuse = (path: string, name: string, countryCode = '') => {
    errors[path] ??= fieldProblem(t, name, { value: form[path] ?? '', countryCode });
  };
  const email = updateCart.body.shape.email.safeParse(form.email ?? '');
  if (!email.success) refuse('email', 'email');
  const phoneText = rules.phone === 'hidden' ? '' : (form.phone ?? '');
  const phone = updateCart.body.shape.phone.safeParse(phoneText);
  if (!phone.success || (rules.phone === 'required' && phoneText.trim() === '')) {
    refuse('phone', 'phone');
  }
  const addresses: Partial<Record<AddressGroup, AddressParts>> = {};
  for (const group of GROUPS) {
    if (!cart.requiresShipping) continue;
    if (group === 'billing' && form.billingSame !== undefined) continue;
    const address = addressOf(form, group, rules);
    const parsed = CheckoutAddress.safeParse(address);
    const wrong = [
      ...(address.lastName === '' ? ['lastName'] : []),
      ...(rules.company === 'required' && address.company === '' ? ['company'] : []),
      ...(parsed.success ? [] : parsed.error.issues.map(({ path }) => String(path[0]))),
      ...addressIssues(address).map(({ path }) => path),
    ];
    for (const name of wrong) refuse(`${group}.${name}`, name, address.countryCode);
    if (parsed.success) addresses[group] = parsed.data;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    body: {
      ...(email.data === undefined ? {} : { email: email.data }),
      phone: phoneText,
      ...(rules.marketingOptIn ? { marketingOptIn: form.marketing !== undefined } : {}),
      ...(rules.orderNotes
        ? { note: (form.note ?? '').trim() === '' ? null : (form.note ?? '') }
        : {}),
      ...(cart.requiresShipping
        ? {
            shippingAddress: addresses.shipping ?? null,
            billingAddress: addresses.billing ?? null,
          }
        : {}),
    },
  };
}

/** The details a signed-in shopper saved, for a cart that has none yet. */
async function savedDetails(scope: CheckoutRequestScope): Promise<FormValues> {
  const session = sessionOfCookies(scope.request.headers.get('cookie'), scope.secure);
  if (session === null || scope.customer === null) return {};
  try {
    const api = scope.customer(session);
    const [profile, { data }] = await Promise.all([
      api.getCustomerProfile(),
      api.listOwnAddresses(),
    ]);
    const address = data.find(({ isDefault }) => isDefault) ?? data[0];
    return {
      email: profile.email,
      phone: profile.phone === '' ? (address?.phone ?? '') : profile.phone,
      ...(address === undefined
        ? { 'shipping.firstName': profile.firstName, 'shipping.lastName': profile.lastName }
        : groupValues('shipping', address)),
    };
  } catch (error) {
    // The form can be filled by hand: a session that ended, or a moment without the API.
    if (!hasStatus(error, 401, 403)) scope.onFailure(error);
    return {};
  }
}

// The steps.

/** The first step that is not done. */
function stepOf(scope: CheckoutRequestScope, cart: CartBody): CheckoutStep {
  if (!readInformation(scope, cart, valuesOf(cart)).ok) return 'information';
  return cart.requiresShipping && cart.shippingRate === null ? 'shipping' : 'payment';
}

interface Shown {
  readonly information?: InformationState;
  readonly message?: string | null;
  readonly refusedCode?: SummaryState['refused'];
  readonly payment?: { readonly method: string | null; readonly terms: boolean };
  readonly termsError?: boolean;
  readonly status?: number;
}

async function stateOf(
  { scope, api, cart }: Visit,
  step: CheckoutStep,
  { information, payment, termsError = false }: Shown,
): Promise<StepState> {
  const params = { cartId: cart.id };
  if (step === 'information') {
    const values = valuesOf(cart);
    const saved = cart.email === null ? await savedDetails(scope) : {};
    return {
      step,
      ...(information ?? { values: { ...values, ...saved }, errors: {}, changed: null }),
    };
  }
  if (step === 'shipping') return { step, offer: await api.listCartShippingRates({ params }) };
  const { required, data } = await api.listCheckoutPaymentMethods({ params });
  return {
    step,
    required,
    methods: data,
    chosen: payment?.method ?? null,
    termsAccepted: payment?.terms ?? false,
    termsError,
  };
}

/** The checkout's page at `step`, or at the first step that is not done before it. */
async function shown(visit: Visit, asked: CheckoutStep | null, how: Shown = {}): Promise<Response> {
  const { scope, cart } = visit;
  const order: readonly CheckoutStep[] = ['information', 'shipping', 'payment'];
  const first = stepOf(scope, cart);
  const isBefore = asked !== null && order.indexOf(asked) < order.indexOf(first);
  const usable = asked !== 'shipping' || cart.requiresShipping;
  const step = asked !== null && isBefore && usable ? asked : first;
  const state = await stateOf(visit, how.information === undefined ? step : 'information', how);
  const { lines, discountCodes, automaticDiscounts } = shownCart(cart, textOf(scope));
  const summary: SummaryState = {
    problems: lines.map(({ problem }) => problem),
    codes: discountCodes,
    automatic: automaticDiscounts,
    refused: how.refusedCode ?? null,
  };
  const content = checkoutPage(scope.look, cart, { state, summary, message: how.message ?? null });
  return page(scope, content, how.status ?? 200);
}

/** The visit with the cart as it is after a refusal: something in it may have changed. */
async function again(visit: Visit): Promise<Visit> {
  return { ...visit, cart: await visit.api.getCart({ params: { cartId: visit.cart.id } }) };
}

/** Why the API refused the order or its payment, for the shopper. */
function refusalOf(error: ApiError, { scope, cart }: Visit): string {
  const { t } = scope.look;
  const { problem, status } = error;
  if (status === 402) return t('storefront.checkout.declined');
  if (status === 503) return t('storefront.checkout.providerAway');
  const code = problem?.code;
  if (code === 'insufficient_stock') return t('storefront.checkout.unavailable');
  if (code === 'cart_locked') return t('storefront.checkout.beingPaid');
  if (code === 'conflict') return t('storefront.checkout.totalChanged');
  if (code === 'validation_error') {
    const isMethod = problem?.errors.some(({ path }) => path === 'paymentMethodId') ?? false;
    return t(isMethod ? 'storefront.checkout.methodGone' : 'storefront.checkout.problem');
  }
  return refusalText(problem, cart.currency, textOf(scope));
}

const isRefusal = (error: unknown): error is ApiError =>
  hasStatus(error, 402, 409, 422, 429, 503) && error.problem !== null;

/** Whether the cart is an order by now: its page answers. */
const isCompleted = (error: ApiError) => reasonOf(error) === 'completed';

const orderPath = (token: string) => `/orders/${token}`;

/** To the order's page, without the cart it was. */
function toOrder({ secure, orderCookies }: CheckoutRequestScope, token: string): Response {
  return redirect(orderPath(token), [clearedCartCookie(secure), ...(orderCookies?.(token) ?? [])]);
}

/** The order a completed cart has become; a cart is completed once, so asking again is safe. */
async function orderOfCompleted({ scope, api, cart }: Visit): Promise<Response> {
  const { order } = await api.completeCheckout({ params: { cartId: cart.id }, body: {} });
  if (order === null) throw new Error('A completed cart has no order');
  return toOrder(scope, order.statusToken);
}

// What the forms do.

async function saveInformation(visit: Visit, form: FormValues): Promise<Response> {
  const { scope, api, cart } = visit;
  const { country } = form;
  const changed = GROUPS.find((group) => group === country) ?? null;
  if (changed !== null) {
    // The form again, with the fields of the country that was chosen (CHK-003).
    return shown(visit, 'information', { information: { values: form, errors: {}, changed } });
  }
  const read = readInformation(scope, cart, form);
  if (!read.ok) {
    return shown(visit, 'information', {
      information: { values: form, errors: read.errors, changed: null },
      message: scope.look.t('storefront.checkout.problem'),
      status: 422,
    });
  }
  try {
    await api.updateCart({ params: { cartId: cart.id }, body: read.body });
  } catch (error) {
    if (!isRefusal(error) || isCompleted(error)) throw error;
    return shown(visit, 'information', {
      information: { values: form, errors: {}, changed: null },
      message: refusalOf(error, visit),
      status: error.status ?? 409,
    });
  }
  return redirect(CHECKOUT);
}

async function chooseRate(visit: Visit, form: FormValues): Promise<Response> {
  const { api, cart } = visit;
  const code = form.rate ?? '';
  if (code === '') return redirect(`${CHECKOUT}?step=shipping`);
  try {
    await api.selectCartShippingRate({ params: { cartId: cart.id }, body: { code } });
  } catch (error) {
    if (!isRefusal(error) || isCompleted(error)) throw error;
    // The rate went away meanwhile: the list shows what there is now.
    if (error.status === 422) return redirect(`${CHECKOUT}?step=shipping`);
    const message = refusalOf(error, visit);
    return shown(await again(visit), 'shipping', { message, status: error.status ?? 409 });
  }
  return redirect(CHECKOUT);
}

async function changeDiscount(visit: Visit, form: FormValues): Promise<Response> {
  const { scope, api, cart } = visit;
  const { t } = scope.look;
  const params = { cartId: cart.id };
  const { remove } = form;
  const code = (remove ?? form.code ?? '').trim();
  const refused = (reason: string, status: number, now: Visit = visit) =>
    shown(now, null, { refusedCode: { code, reason }, status });
  if (code === '' || code.length > DISCOUNT_CODE_MAX_LENGTH) {
    return refused(t('storefront.checkout.enterCode'), 422);
  }
  try {
    await (remove === undefined
      ? api.applyCartDiscountCode({ params, body: { code } })
      : api.removeCartDiscountCode({ params: { ...params, code } }));
  } catch (error) {
    if (!isRefusal(error) || isCompleted(error)) throw error;
    return refused(refusalOf(error, visit), error.status ?? 409, await again(visit));
  }
  return redirect(CHECKOUT);
}

/** Pays, or places an order that is paid later or costs nothing. */
async function pay(visit: Visit, form: FormValues): Promise<Response> {
  const { scope, api, cart } = visit;
  if (stepOf(scope, cart) !== 'payment') return redirect(CHECKOUT);
  const params = { cartId: cart.id };
  const terms = form.terms !== undefined;
  const chosen = PaymentProviderId.safeParse(form.method);
  const method = chosen.success ? chosen.data : null;
  const payment = { method, terms };
  if (scope.look.rules.termsRequired && !terms) {
    return shown(visit, 'payment', { payment, termsError: true, status: 422 });
  }
  const agreed = {
    termsAccepted: terms,
    // As the page said it: another total by now is shown again before anyone pays it.
    expectedTotal: { amount: Number(form.total ?? Number.NaN), currency: cart.currency },
  };
  if (!Number.isSafeInteger(agreed.expectedTotal.amount)) return redirect(CHECKOUT);
  try {
    const { required, data } = await api.listCheckoutPaymentMethods({ params });
    const offered = data.find(({ id }) => id === method);
    if (required && offered === undefined) {
      const message = scope.look.t('storefront.checkout.methodGone');
      return await shown(visit, 'payment', { payment, message, status: 422 });
    }
    if (offered?.flow === 'redirect') {
      const session = await api.createPaymentSession({
        params,
        body: {
          ...agreed,
          paymentMethodId: offered.id,
          returnUrl: `${scope.origin}${CHECKOUT_RETURN}`,
        },
      });
      if (session.redirectUrl !== null) {
        return page(scope, handOffPage(scope.look, session.redirectUrl));
      }
      // It has an outcome already: the shopper paid, and closed the page before coming back.
      const query = new URLSearchParams({ [PAYMENT_SESSION_PARAMETER]: session.id });
      return redirect(`${CHECKOUT_RETURN}?${query.toString()}`);
    }
    const { order } = await api.completeCheckout({
      params,
      body: { ...agreed, ...(offered === undefined ? {} : { paymentMethodId: offered.id }) },
    });
    if (order === null) throw new Error('An order that is not paid online was not placed');
    return toOrder(scope, order.statusToken);
  } catch (error) {
    if (!isRefusal(error) || isCompleted(error)) throw error;
    const message = refusalOf(error, visit);
    const status = error.status ?? 409;
    return shown(await again(visit), 'payment', { payment, message, status });
  }
}

/** The word for the page after a payment that failed (P4.7.8). */
function problemOf(error: ApiError): keyof typeof PROBLEMS {
  const reason = error.problem?.meta.providerCode;
  if (reason === 'expired') return 'expired';
  if (reason === 'canceled') return 'canceled';
  return reason === 'order_impossible' ? 'refunded' : 'declined';
}

/**
 * The shopper comes back from the provider (P4.7.3). What the address says proves nothing: the API,
 * which is told it, asks the provider itself.
 */
async function returned(scope: CheckoutRequestScope): Promise<Response> {
  const { request, look, secure } = scope;
  const { searchParams } = new URL(request.url);
  const session = PaymentSessionId.safeParse(searchParams.get(PAYMENT_SESSION_PARAMETER));
  const held = cartOfCookies(request.headers.get('cookie'), secure);
  if (!session.success || held === null) return page(scope, noticePage(look, 'lost'), 404);
  const waiting = () => {
    const asked = Number.parseInt(searchParams.get('try') ?? '0', 10);
    const count = Number.isNaN(asked) || asked < 0 ? 0 : Math.min(asked, PENDING_TRIES);
    const query = new URLSearchParams({
      [PAYMENT_SESSION_PARAMETER]: session.data,
      try: String(count + 1),
    });
    return page(
      scope,
      pendingPage(look, {
        url: `${CHECKOUT_RETURN}?${query.toString()}`,
        seconds: count >= PENDING_TRIES ? null : Math.min(2 + count, PENDING_SECONDS_MAX),
      }),
    );
  };
  try {
    const { order } = await scope.api(held.token).completeCheckout({
      params: { cartId: held.cartId },
      body: {
        paymentSessionId: session.data,
        returnQuery: searchParams.toString().slice(0, 2_000),
      },
    });
    return order === null ? waiting() : toOrder(scope, order.statusToken);
  } catch (error) {
    if (hasStatus(error, 402)) return redirect(`${CHECKOUT}?problem=${problemOf(error)}`);
    if (hasStatus(error, 404)) return page(scope, noticePage(look, 'lost'), 404);
    // The money may be taken: whatever failed on the way, the worker finishes it, and so does
    // asking again. Never a page that invites to pay twice.
    scope.onFailure(error);
    return waiting();
  }
}

const POSTS = {
  information: saveInformation,
  shipping: chooseRate,
  discount: changeDiscount,
  pay,
} as const;

function problemText({ look, request }: CheckoutRequestScope): string | null {
  const word = new URL(request.url).searchParams.get('problem') ?? '';
  return Object.hasOwn(PROBLEMS, word) ? look.t(PROBLEMS[word as keyof typeof PROBLEMS]) : null;
}

const askedStep = (request: Request): CheckoutStep | null => {
  const word = new URL(request.url).searchParams.get('step');
  return word === 'information' || word === 'shipping' ? word : null;
};

async function respond(scope: CheckoutRequestScope, form: FormValues | null): Promise<Response> {
  const { request, path, secure } = scope;
  const [section, ...rest] = path;
  if (section === 'return' && form === null && rest.length === 0) return returned(scope);
  const post =
    section !== undefined && rest.length === 0 && Object.hasOwn(POSTS, section)
      ? POSTS[section as keyof typeof POSTS]
      : null;
  // A reload of a page a form answered with asks for the form's address.
  if (section !== undefined && (post === null || form === null)) return redirect(CHECKOUT);
  const held = cartOfCookies(request.headers.get('cookie'), secure);
  // The cart's page finds the cart a signed-in shopper has elsewhere, and says when there is none.
  if (held === null) return redirect('/cart');
  const api = scope.api(held.token);
  const visit = { scope, api, cart: await api.getCart({ params: { cartId: held.cartId } }) };
  if (visit.cart.status === 'completed') return orderOfCompleted(visit);
  if (visit.cart.lines.length === 0) return redirect('/cart');
  if (post === null || form === null) {
    scope.onStarted?.(visit.cart.id);
    return shown(visit, askedStep(request), { message: problemText(scope) });
  }
  try {
    return await post(visit, form);
  } catch (error) {
    if (error instanceof ApiError && isCompleted(error)) return orderOfCompleted(visit);
    throw error;
  }
}

/**
 * The answer to an address under `/checkout`: a page; a redirect to the cart without one that can
 * be bought, or to the order once there is one; 403 for a form no page of the store shows; 503
 * while the API is away.
 */
export async function checkoutResponse(scope: CheckoutRequestScope): Promise<Response> {
  const { request } = scope;
  let form: FormValues | null = null;
  // A gateway that tells the shopper's return beside the shopper (ADR-024). It is signed by nobody,
  // so it changes nothing: the API asks the gateway itself.
  if (request.method === 'POST' && scope.path[0] === 'return') return plain(204);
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
    if (hasStatus(error, 404)) return redirect('/cart');
    scope.onFailure(error);
    return page(scope, noticePage(scope.look, 'failed'), 503);
  }
}

/** The page of the order with this token, for whoever has its address (P4.7.6). */
export async function orderResponse(
  scope: Pick<CheckoutRequestScope, 'api' | 'look' | 'onFailure'> & {
    /** The page that tells pixels of a purchase that was just made. */
    readonly frame?: string | undefined;
  },
  orderToken: string,
): Promise<Response> {
  const { api, frame, look, onFailure } = scope;
  try {
    const order = await api(null).getStorefrontOrder({ params: { orderToken } });
    return page(scope, {
      ...orderPage(look, order, `/orders/${orderToken}/reviews`),
      ...(frame === undefined ? {} : { frame }),
    });
  } catch (error) {
    if (hasStatus(error, 404, 422, 400)) return page(scope, noticePage(look, 'noOrder'), 404);
    onFailure(error);
    return page(scope, noticePage(look, 'orderFailed'), 503);
  }
}

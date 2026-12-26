// The checkout on a store's host (P4-WP7): which step it shows, the form of each country, what the
// merchant asks for, who may post a form, how a payment starts, comes back and fails, and the
// order's page.
import { createHash } from 'node:crypto';

import { CART_TOKEN_HEADER, SHOPPER_IP_HEADER } from '@sb/contracts';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { createFormatters } from '@sb/i18n';
import { describe, expect, it } from 'vitest';

import { createCheckoutApi } from '../data/checkout-api.ts';
import type { CustomerApi } from '../data/customer-api.ts';
import { translatorFor } from '../i18n.ts';
import { checkoutResponse, orderResponse } from './checkout.ts';
import type { CartBody, CheckoutLook, CheckoutRules, OrderBody } from './checkout-pages.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const CART = 'cart_01jcz7m3k8e4rt5v6w7x8y9zab';
const TOKEN = 'c'.repeat(43);
const HELD = `sb_cart=${CART}.${TOKEN}`;
const CLEARED = 'sb_cart=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax';
const PAYMENT = 'ps_01jcz7m3k8e4rt5v6w7x8y9zab';
const ORDER_TOKEN = 'o'.repeat(43);
const CARD = 'pm_01jcz7m3k8e4rt5v6w7x8y9zab';
const CASH = 'pm_01jcz7m3k8e4rt5v6w7x8y9zac';
const BANK = 'https://bank.example/pay/1';

const eur = (amount: number) => ({ amount, currency: 'EUR' });

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  company: '',
  address1: 'Hauptstraße 1',
  address2: '',
  city: 'Berlin',
  regionCode: '',
  postalCode: '10115',
  countryCode: 'DE',
};

function cartBody(changes: Partial<CartBody> = {}): CartBody {
  return {
    id: CART,
    status: 'active',
    isPrepared: false,
    currency: 'EUR',
    note: null,
    attributes: [],
    lines: [
      {
        id: 'cl_01jcz7m3k8e4rt5v6w7x8y9zab',
        quantity: 2,
        properties: [{ name: 'Engraving', value: '<b>Ada</b>' }],
        variantId: 'var_01jcz7m3k8e4rt5v6w7x8y9zab',
        productHandle: 'mug',
        productTitle: 'Mug',
        variantTitle: 'Blue',
        sku: null,
        options: ['Blue'],
        image: {
          id: 'med_01jcz7m3k8e4rt5v6w7x8y9zab',
          url: 'https://img.example/mug.webp',
          width: 800,
          height: 800,
          alt: 'A mug',
          focalPoint: null,
          sizes: [{ width: 160, url: 'https://img.example/mug-160.webp' }],
          placeholder: null,
        },
        unitPrice: eur(1_000),
        compareAtPrice: null,
        subtotal: eur(2_000),
        discount: eur(0),
        total: eur(2_000),
        availability: { available: true, reason: null, quantityAvailable: 9 },
        isCustom: false,
      },
    ],
    itemCount: 2,
    email: null,
    phone: '',
    shippingAddress: null,
    billingAddress: null,
    marketingOptIn: false,
    requiresShipping: true,
    shippingRate: null,
    discounts: [],
    automaticDiscounts: [],
    totals: {
      subtotal: eur(2_000),
      discountTotal: eur(0),
      shippingTotal: null,
      taxTotal: eur(0),
      total: eur(2_000),
      taxesIncluded: false,
      calculationVersion: 1,
    },
    notices: [],
    checkoutReady: true,
    version: 2,
    updatedAt: NOW.toISOString(),
    expiresAt: '2027-01-21T10:00:00.000Z',
    ...changes,
  };
}

const addressed = (changes: Partial<CartBody> = {}) =>
  cartBody({ email: 'ada@example.test', shippingAddress: ADDRESS, ...changes });

const ready = (changes: Partial<CartBody> = {}) =>
  addressed({
    shippingRate: {
      code: 'std',
      name: 'Standard',
      amount: eur(490),
      deliveryEstimate: '',
      method: 'shipping',
    },
    totals: {
      subtotal: eur(2_000),
      discountTotal: eur(200),
      shippingTotal: eur(490),
      taxTotal: eur(435),
      total: eur(2_725),
      taxesIncluded: false,
      calculationVersion: 1,
    },
    ...changes,
  });

const digital = (changes: Partial<CartBody> = {}) =>
  cartBody({ requiresShipping: false, email: 'ada@example.test', ...changes });

function problem(
  status: number,
  code: string,
  { meta = {}, errors = [] }: { meta?: object; errors?: readonly object[] } = {},
): Response {
  return Response.json(
    { type: 'about:blank', title: code, status, code, detail: code, requestId: 'r', errors, meta },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
}

const json = (body: unknown, status = 200) => Response.json(body, { status });
const method = (id: string, flow: 'redirect' | 'manual', test = false) => ({
  id,
  name: flow === 'manual' ? 'Cash' : 'Card',
  flow,
  instructions: flow === 'manual' ? 'Have it ready.' : '',
  test,
});
const methods = (...data: ReturnType<typeof method>[]) => json({ required: true, data });
const session = (redirectUrl: string | null) =>
  json(
    {
      id: PAYMENT,
      status: redirectUrl === null ? 'authorized' : 'requires_action',
      amount: eur(2_725),
      redirectUrl,
      expiresAt: NOW.toISOString(),
    },
    201,
  );
const completed = () =>
  json({
    status: 'completed',
    order: {
      id: 'ord_01jcz7m3k8e4rt5v6w7x8y9zab',
      name: '#1001',
      statusToken: ORDER_TOKEN,
    },
  });

const RULES: CheckoutRules = {
  phone: 'optional',
  company: 'hidden',
  orderNotes: false,
  marketingOptIn: true,
  termsRequired: false,
};

const look = (
  rules: Partial<CheckoutRules> = {},
  policies: CheckoutLook['policies'] = [],
): CheckoutLook => ({
  policies,
  storeName: 'Mugs <& Co>',
  countryCode: 'DE',
  locale: 'en',
  t: translatorFor('en'),
  variables: { '--sb-color-accent': '#123456' },
  fontFaces: '',
  formatters: createFormatters({ locale: 'en', timeZone: 'Europe/Berlin' }),
  logo: { url: 'https://logo.example/l.webp', width: 400, height: 100 },
  rules: { ...RULES, ...rules },
});

interface AskOptions {
  readonly cookie?: string;
  readonly form?: Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly rules?: Partial<CheckoutRules>;
  readonly policies?: CheckoutLook['policies'];
  readonly customer?: Pick<CustomerApi, 'getCustomerProfile' | 'listOwnAddresses'>;
}

/** The API, answering as `answers` says, one after the other, and what it was asked. */
function fakeApi(answers: readonly (Response | Error)[]) {
  const calls: { route: string; body: unknown }[] = [];
  const waiting = [...answers];
  const api = (cartToken: string | null) =>
    createCheckoutApi({
      baseUrl: 'http://api.test',
      keys: parseKeyRing(`test:${'ab'.repeat(32)}`),
      storeId: 'store_01jxq6fd1ve7t9w5a8m2b3c4d5',
      cartToken,
      shopperIp: '203.0.113.7',
      clock: { now: () => NOW },
      fetch: (input, init) => {
        const sent = new Headers(init?.headers);
        expect(sent.get('authorization')).toMatch(/^Bearer /);
        expect(sent.get(CART_TOKEN_HEADER)).toBe(cartToken);
        expect(sent.get(SHOPPER_IP_HEADER)).toBe('203.0.113.7');
        expect(init?.cache).toBe('no-store');
        const { pathname } = new URL(input instanceof Request ? input.url : input);
        calls.push({
          route: `${init?.method ?? ''} ${pathname
            .replace('/storefront/v1', '')
            .replace(`/carts/${CART}`, 'cart')}`,
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        });
        const next = waiting.shift();
        if (next === undefined) throw new Error('The API was asked more than expected');
        return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
      },
    });
  return { api, calls, waiting };
}

async function seen(response: Response) {
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  return {
    status: response.status,
    location: response.headers.get('location'),
    cookies: response.headers.getSetCookie(),
    headers: response.headers,
    body: await response.text(),
  };
}

async function ask(
  address: string,
  answers: readonly (Response | Error)[] = [],
  { cookie = HELD, form, headers = {}, rules, policies, customer }: AskOptions = {},
) {
  const { api, calls, waiting } = fakeApi(answers);
  const failures: unknown[] = [];
  const url = new URL(`http://mugs.stores.localhost${address}`);
  const response = await checkoutResponse({
    request: new Request(url, {
      headers: {
        cookie,
        ...(form === undefined
          ? {}
          : {
              'content-type': 'application/x-www-form-urlencoded',
              'sec-fetch-site': 'same-origin',
            }),
        ...headers,
      },
      ...(form === undefined ? {} : { method: 'POST', body: new URLSearchParams(form).toString() }),
    }),
    path: url.pathname.split('/').slice(2),
    api,
    customer: customer === undefined ? null : () => customer,
    look: look(rules, policies),
    origin: 'http://mugs.stores.localhost:3000',
    secure: false,
    onFailure: (error) => failures.push(error),
  });
  expect(waiting, 'answers the API was not asked for').toEqual([]);
  return { ...(await seen(response)), calls, failures };
}

const routes = (calls: readonly { route: string }[]) => calls.map(({ route }) => route);

const FORM = {
  email: 'Ada@Example.test',
  phone: '',
  marketing: 'on',
  'shipping.countryCode': 'DE',
  'shipping.firstName': 'Ada',
  'shipping.lastName': 'Lovelace',
  'shipping.address1': 'Hauptstraße 1',
  'shipping.postalCode': '10115',
  'shipping.city': 'Berlin',
  billingSame: 'on',
  'billing.countryCode': 'DE',
};

describe('the checkout’s pages', () => {
  it('hold their own style and script by hash, and show pictures of their origins alone', async () => {
    const { headers, body } = await ask('/checkout', [json(cartBody())]);
    const hash = (tag: string) => {
      const text = new RegExp(`<${tag}>([\\s\\S]*)</${tag}>`).exec(body)?.[1] ?? '';
      return `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
    };
    expect(headers.get('content-security-policy')).toBe(
      `default-src 'none'; style-src ${hash('style')}; script-src ${hash('script')}; ` +
        "img-src https://img.example https://logo.example; font-src 'self'; form-action 'self'; " +
        "base-uri 'none'; frame-ancestors 'none'",
    );
    expect(body).toContain('--sb-color-accent:#123456');
    expect(body).toContain('alt="Mugs &lt;&amp; Co&gt;"');
    expect(body).not.toMatch(/\sstyle=|\son\w+=/);
    expect(body).not.toMatch(/(?:margin|padding|border)-(?:left|right)|[;{](?:left|right):/);
    expect(headers.get('x-robots-tag')).toBe('noindex');
  });

  it('show what a shopper wrote as text', async () => {
    const { body } = await ask('/checkout', [json(cartBody())]);
    expect(body).toContain('Engraving: &lt;b&gt;Ada&lt;/b&gt;');
  });

  it('go to the cart without one, with an empty one, and with one that is gone', async () => {
    const without = await ask('/checkout', [], { cookie: '' });
    const empty = await ask('/checkout', [json(cartBody({ lines: [] }))]);
    const gone = await ask('/checkout', [problem(404, 'not_found')]);
    for (const { status, location } of [without, empty, gone]) {
      expect([status, location]).toEqual([303, '/cart']);
    }
  });

  it('go to the order once the cart is one', async () => {
    const { location, cookies, calls } = await ask('/checkout', [
      json(ready({ status: 'completed' })),
      completed(),
    ]);
    expect(location).toBe(`/orders/${ORDER_TOKEN}`);
    expect(cookies).toEqual([CLEARED]);
    expect(calls[1]).toEqual({ route: 'POST cart/complete', body: {} });
  });

  it('say when the platform fails, and lead back from an address that is none', async () => {
    const failed = await ask('/checkout', [new TypeError('fetch failed')]);
    expect(failed.status).toBe(503);
    expect(failed.failures).toHaveLength(1);
    for (const path of ['/checkout/pay', '/checkout/nothing', '/checkout/information/more']) {
      expect((await ask(path)).location).toBe('/checkout');
    }
  });

  it('take a form of the store itself alone', async () => {
    const sibling = await ask('/checkout/pay', [], {
      form: {},
      headers: { 'sec-fetch-site': 'same-site' },
    });
    expect([sibling.status, sibling.calls]).toEqual([403, []]);
    const type = { 'content-type': 'application/json' };
    expect((await ask('/checkout/pay', [], { form: {}, headers: type })).status).toBe(415);
    const long = { note: 'x'.repeat(70_000) };
    expect((await ask('/checkout/information', [], { form: long })).status).toBe(413);
  });
});

describe('contact and delivery (CHK-001, CHK-003, CHK-011)', () => {
  it('start with the store’s country, whose form it is', async () => {
    const { body } = await ask('/checkout', [json(cartBody())]);
    expect(body).toContain('<option value="DE" selected>Germany</option>');
    expect(body).toContain('autocomplete="shipping postal-code"');
    expect(body).toContain('Postal code</label>');
    expect(body).not.toContain('name="shipping.regionCode"');
    expect(body).not.toContain('name="shipping.company"');
    expect(body).not.toContain('name="note"');
    expect(body).toContain('id="billingSame" name="billingSame" checked');
    // Consent is the shopper's own act.
    expect(body).toMatch(/name="marketing">/);
  });

  it('start with what a signed-in shopper saved, or empty when that fails', async () => {
    const cookie = `${HELD}; sb_customer=${'a'.repeat(43)}`;
    const saved = {
      ...ADDRESS,
      id: 'addr_01jcz7m3k8e4rt5v6w7x8y9zab',
      phone: '030 1',
      isDefault: true,
    };
    const customer = {
      getCustomerProfile: () =>
        Promise.resolve({ email: 'saved@example.test', firstName: 'A', lastName: 'B', phone: '' }),
      listOwnAddresses: () => Promise.resolve({ data: [saved] }),
    } as unknown as CustomerApi;
    const { body } = await ask('/checkout', [json(cartBody())], { cookie, customer });
    for (const value of ['saved@example.test', '030 1', 'Hauptstraße 1']) {
      expect(body).toContain(`value="${value}"`);
    }
    const broken = {
      ...customer,
      getCustomerProfile: () => Promise.reject(new TypeError('fetch failed')),
    } as unknown as CustomerApi;
    const without = await ask('/checkout', [json(cartBody())], { cookie, customer: broken });
    expect([without.status, without.failures.length]).toEqual([200, 1]);
  });

  it('show the form of another country without saving anything', async () => {
    const { status, body, calls } = await ask('/checkout/information', [json(cartBody())], {
      form: { ...FORM, 'shipping.countryCode': 'US', country: 'shipping' },
    });
    expect(status).toBe(200);
    expect(routes(calls)).toEqual(['GET cart']);
    expect(body).toContain('ZIP code</label>');
    expect(body).toContain('<option value="CA">California</option>');
    expect(body).toContain('value="Ada@Example.test"');
    expect(body).toMatch(/id="shipping\.countryCode"[^>]* autofocus/);
  });

  it('are saved, and lead on', async () => {
    const { status, location, calls } = await ask(
      '/checkout/information',
      [json(cartBody()), json(addressed())],
      { form: FORM },
    );
    expect([status, location]).toEqual([303, '/checkout']);
    expect(calls[1]).toEqual({
      route: 'PATCH cart',
      body: {
        email: 'Ada@Example.test',
        phone: '',
        marketingOptIn: true,
        shippingAddress: ADDRESS,
        billingAddress: null,
      },
    });
  });

  it('name everything that is wrong, in the words of the country', async () => {
    const { status, body, calls } = await ask('/checkout/information', [json(cartBody())], {
      form: {
        ...FORM,
        email: 'ada',
        phone: 'call me',
        'shipping.lastName': ' ',
        'shipping.postalCode': '1',
        billingSame: '',
      },
      rules: { company: 'required' },
    });
    expect(status).toBe(422);
    expect(routes(calls)).toEqual(['GET cart']);
    expect(body).toContain('role="alert"');
    for (const [name, text] of [
      ['email', 'Enter an email address'],
      ['phone', 'Use digits'],
      ['shipping.lastName', 'Fill in this field.'],
      ['shipping.company', 'Fill in this field.'],
      ['shipping.postalCode', 'This does not match the country. Use one like'],
    ] as const) {
      expect(body).toContain(`aria-describedby="${name}-error"`);
      expect(body).toMatch(new RegExp(`id="${name}-error">${text}`));
    }
  });

  it('check a billing address of its own', async () => {
    const { billingSame, ...own } = FORM;
    expect(billingSame).toBe('on');
    const missing = await ask('/checkout/information', [json(cartBody())], { form: own });
    expect(missing.body).toContain('id="billing.address1-error"');
    const billing = {
      'billing.countryCode': 'AT',
      'billing.lastName': 'Byron',
      'billing.address1': 'Ring 1',
      'billing.postalCode': '1010',
      'billing.city': 'Wien',
    };
    const { calls } = await ask('/checkout/information', [json(cartBody()), json(addressed())], {
      form: { ...own, ...billing },
    });
    expect(calls[1]?.body).toMatchObject({
      billingAddress: { lastName: 'Byron', countryCode: 'AT' },
    });
  });

  it('ask what the merchant asks: a phone number, a note, no offers', async () => {
    const rules = { phone: 'required', orderNotes: true, marketingOptIn: false } as const;
    const { body } = await ask('/checkout', [json(cartBody())], { rules });
    expect(body).toMatch(/<label for="phone">Phone<\/label>/);
    expect(body).toContain('<textarea id="note"');
    expect(body).not.toContain('name="marketing"');
    const { calls } = await ask('/checkout/information', [json(cartBody()), json(addressed())], {
      rules,
      form: { ...FORM, phone: '030 123', note: 'Ring twice' },
    });
    expect(calls[1]?.body).toMatchObject({ phone: '030 123', note: 'Ring twice' });
    expect(calls[1]?.body).not.toHaveProperty('marketingOptIn');
  });

  it('offer no change of what the store put together (ORD-008)', async () => {
    const { body } = await ask('/checkout', [json(cartBody({ isPrepared: true }))]);
    expect(body).toContain('put this order together for you.');
    expect(body).not.toContain('name="code"');
    expect(body).not.toContain('Change the cart');
    const own = await ask('/checkout', [json(cartBody())]);
    expect(own.body).toContain('name="code"');
  });

  it('are the contact alone when nothing ships', async () => {
    const { body } = await ask('/checkout', [json(digital({ email: null }))]);
    expect(body).not.toContain('shipping.countryCode');
    expect(body).toContain('Continue to payment');
    const { calls } = await ask('/checkout/information', [json(digital()), json(digital())], {
      form: { email: 'ada@example.test' },
    });
    expect(calls[1]?.body).not.toHaveProperty('shippingAddress');
  });

  it('say why the API did not take them', async () => {
    const paid = problem(409, 'cart_locked', { meta: { reason: 'paid' } });
    const { status, body } = await ask('/checkout/information', [json(cartBody()), paid], {
      form: FORM,
    });
    expect(status).toBe(409);
    expect(body).toContain('This order has been paid for');
    expect(body).toContain('value="Ada@Example.test"');
  });
});

describe('the shipping method', () => {
  const rate = (code: string, amount: number, selected = false) => ({
    code,
    name: code,
    amount: eur(amount),
    deliveryEstimate: '2 days',
    selected,
  });
  const offer = json({ status: 'available', rates: [rate('free', 0), rate('std', 490, true)] });

  it('is chosen from what is offered to the address', async () => {
    const { body } = await ask('/checkout', [json(addressed()), offer.clone()]);
    expect(body).toMatch(/value="std" required checked/);
    expect(body).toContain('>Free<');
    expect(body).toContain('<address><bdi>Ada Lovelace</bdi><br>');
    expect(body).toContain('Change: Contact and delivery');
    const { location, calls } = await ask(
      '/checkout/shipping',
      [json(addressed()), json(ready())],
      {
        form: { rate: 'std' },
      },
    );
    expect(location).toBe('/checkout');
    expect(calls[1]).toEqual({ route: 'PUT cart/shipping-rate', body: { code: 'std' } });
  });

  it('can be to collect the order, with where and when (FUL-004)', async () => {
    const pickup = {
      ...rate('pickup:1', 0),
      method: 'pickup',
      instructions: 'Marktplatz <1>\nEvery day',
    };
    const offered = json({ status: 'available', rates: [pickup] });
    const { body } = await ask('/checkout', [json(addressed()), offered]);
    expect(body).toContain('<small class="preline">Marktplatz &lt;1&gt;\nEvery day</small>');
  });

  it('can be changed later, and not chosen before there is an address', async () => {
    const later = await ask('/checkout?step=shipping', [json(ready()), offer.clone()]);
    expect(later.body).toContain('Choose how your order is shipped.');
    const early = await ask('/checkout?step=shipping', [json(cartBody())]);
    expect(early.body).toContain('name="email"');
    const never = await ask('/checkout?step=shipping', [json(digital()), methods()]);
    expect(never.body).toContain('This store cannot take payments at the moment.');
  });

  it('says when there is none, with the way to another address', async () => {
    for (const [status, text] of [
      ['no_zone', 'This store does not ship to your address.'],
      ['no_rate', 'This store has no shipping option'],
    ] as const) {
      const { body } = await ask('/checkout', [json(addressed()), json({ status, rates: [] })]);
      expect(body).toContain(text);
      expect(body).toContain('href="/checkout?step=information"');
    }
  });

  it('is asked again when it went away, or the cart could not change', async () => {
    const gone = await ask(
      '/checkout/shipping',
      [json(addressed()), problem(422, 'validation_error')],
      { form: { rate: 'old' } },
    );
    expect(gone.location).toBe('/checkout?step=shipping');
    const none = await ask('/checkout/shipping', [json(addressed())], { form: {} });
    expect(none.location).toBe('/checkout?step=shipping');
    const away = await ask(
      '/checkout/shipping',
      [json(ready()), problem(503, 'provider_unavailable'), json(ready()), offer.clone()],
      { form: { rate: 'std' } },
    );
    expect(away.status).toBe(503);
    expect(away.body).toContain('does not answer at the moment');
  });
});

describe('the summary and the discount code (CHK-002, CHK-004, CHK-005)', () => {
  it('has the total in its bar, and every amount of it', async () => {
    const { body } = await ask('/checkout', [json(ready()), methods(method(CARD, 'redirect'))]);
    expect(body).toContain('<span>Order summary</span><span>€27.25</span>');
    for (const amount of ['€20.00', '€2.00', '€4.90', '€4.35']) expect(body).toContain(amount);
    const early = await ask('/checkout', [json(cartBody())]);
    expect(early.body).toContain('Worked out in the next steps');
  });

  const discount = {
    code: 'TEN',
    title: '',
    kind: 'percentage' as const,
    applicable: true,
    reason: null,
    minimumSubtotal: null,
    minimumQuantity: null,
    amount: eur(200),
  };

  it('takes a code and gives it back', async () => {
    const applied = await ask('/checkout/discount', [json(ready()), json(ready())], {
      form: { code: ' ten ' },
    });
    expect(applied.location).toBe('/checkout');
    expect(applied.calls[1]).toEqual({ route: 'POST cart/discount-codes', body: { code: 'ten' } });
    const shown = await ask('/checkout', [
      json(
        ready({
          discounts: [discount],
          automaticDiscounts: [{ title: 'Sale <week>', kind: 'percentage', amount: eur(100) }],
        }),
      ),
      methods(method(CARD, 'redirect')),
    ]);
    expect(shown.body).toContain('Remove TEN');
    // An automatic one is only shown.
    expect(shown.body).toContain('Sale &lt;week&gt;');
    expect(shown.body).not.toContain('Remove Sale');
    const removed = await ask('/checkout/discount', [json(ready()), json(ready())], {
      form: { remove: 'TEN' },
    });
    expect(routes(removed.calls)).toEqual(['GET cart', 'DELETE cart/discount-codes/TEN']);
  });

  it('says why a code does not apply, where it was typed', async () => {
    const refusal = problem(422, 'discount_not_applicable', { meta: { reason: 'expired' } });
    const { status, body } = await ask(
      '/checkout/discount',
      [json(cartBody()), refusal, json(cartBody())],
      { form: { code: 'OLD' } },
    );
    expect(status).toBe(422);
    expect(body).toContain('id="code-error">This code has expired.');
    expect(body).toContain('<details class="summary" open>');
    const none = await ask('/checkout/discount', [json(cartBody())], { form: { code: ' ' } });
    expect(none.body).toContain('Enter a discount code.');
  });
});

describe('paying (P4.7.5)', () => {
  const form = { method: CARD, total: '2725' };

  it('states the amount, and hands over to the provider’s page', async () => {
    const card = methods(method(CARD, 'redirect', true));
    const shown = await ask('/checkout', [json(ready()), card.clone()]);
    expect(shown.body).toContain('>Pay €27.25</button>');
    expect(shown.body).toContain('Test mode: no money is taken.');
    const { status, body, calls, headers } = await ask(
      '/checkout/pay',
      [json(ready()), card.clone(), session(BANK)],
      { form },
    );
    expect(calls[2]).toEqual({
      route: 'POST cart/payment-sessions',
      body: {
        paymentMethodId: CARD,
        termsAccepted: false,
        expectedTotal: eur(2_725),
        returnUrl: 'http://mugs.stores.localhost:3000/checkout/return',
      },
    });
    // A page, as `form-action` would stop a redirect to another origin.
    expect(status).toBe(200);
    expect(body).toContain(`<meta http-equiv="refresh" content="0;url=${BANK}">`);
    // A gateway lets nobody pay who does not come from the store's address; it learns no more.
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(body).toContain(`<a class="button" href="${BANK}">`);
    expect(headers.get('content-security-policy')).toContain("form-action 'self'");
  });

  it('goes on when the payment has an outcome already', async () => {
    const { location } = await ask(
      '/checkout/pay',
      [json(ready({ status: 'locked' })), methods(method(CARD, 'redirect')), session(null)],
      { form },
    );
    expect(location).toBe(`/checkout/return?payment=${PAYMENT}`);
  });

  it('places an order that is paid later, or free', async () => {
    const both = methods(method(CARD, 'redirect'), method(CASH, 'manual'));
    const shown = await ask('/checkout', [json(ready()), both.clone()]);
    expect(shown.body).toContain('Place order · €27.25');
    expect(shown.body).toContain('Have it ready.');
    const cash = await ask('/checkout/pay', [json(ready()), both.clone(), completed()], {
      form: { ...form, method: CASH },
    });
    expect(cash.calls[2]?.body).toMatchObject({ paymentMethodId: CASH });
    expect([cash.location, cash.cookies]).toEqual([`/orders/${ORDER_TOKEN}`, [CLEARED]]);
    const free = json({ required: false, data: [] });
    const nothing = await ask('/checkout', [json(digital()), free.clone()]);
    expect(nothing.body).toContain('There is nothing to pay for this order.');
    const placed = await ask('/checkout/pay', [json(digital()), free.clone(), completed()], {
      form: { total: '0' },
    });
    expect(placed.calls[2]?.body).not.toHaveProperty('paymentMethodId');
  });

  it('needs the terms where the merchant does', async () => {
    const rules = { termsRequired: true };
    const { status, body } = await ask(
      '/checkout/pay',
      [json(ready()), methods(method(CARD, 'redirect'))],
      { form, rules },
    );
    expect(status).toBe(422);
    expect(body).toContain('id="terms-error"');
    const { calls } = await ask(
      '/checkout/pay',
      [json(ready()), methods(method(CARD, 'redirect')), session(BANK)],
      { form: { ...form, terms: 'on' }, rules },
    );
    expect(calls[2]?.body).toMatchObject({ termsAccepted: true });
  });

  it('links to the terms beside their box once they are written', async () => {
    const answers = () => [json(ready()), methods(method(CARD, 'redirect'))];
    const link = 'href="/policies/terms"';
    const count = async (options: AskOptions) =>
      (await ask('/checkout', answers(), options)).body.split(link).length - 1;

    expect(await count({ rules: { termsRequired: true } })).toBe(0);
    expect(await count({ policies: ['terms'] })).toBe(1);
    // Beside the box, and under the page with the others.
    expect(await count({ rules: { termsRequired: true }, policies: ['terms'] })).toBe(2);
  });

  it('is not possible before the steps before it, nor without the total that was shown', async () => {
    expect((await ask('/checkout/pay', [json(cartBody())], { form })).location).toBe('/checkout');
    const { total, ...without } = form;
    expect(total).toBe('2725');
    expect((await ask('/checkout/pay', [json(ready())], { form: without })).location).toBe(
      '/checkout',
    );
  });

  it.each([
    [409, 'insufficient_stock', {}, 'can no longer be bought'],
    [409, 'conflict', { meta: { reason: 'total_changed' } }, 'The total has changed.'],
    [503, 'provider_unavailable', {}, 'does not answer at the moment'],
    [402, 'payment_failed', {}, 'The payment did not go through'],
    [429, 'rate_limited', {}, 'That was too quick'],
    [422, 'discount_not_applicable', { meta: { reason: 'usage_limit_reached' } }, 'used up'],
    [422, 'validation_error', { errors: [] }, 'Check the fields'],
    [
      422,
      'validation_error',
      { errors: [{ path: 'paymentMethodId', code: 'not_offered', message: 'x' }] },
      'no longer available',
    ],
  ] as const)('stays with the reason: %i %s', async (status, code, details, text) => {
    const card = methods(method(CARD, 'redirect'));
    const answer = await ask(
      '/checkout/pay',
      [json(ready()), card.clone(), problem(status, code, details), json(ready()), card.clone()],
      { form },
    );
    expect(answer.status).toBe(status);
    expect(answer.body).toContain(text);
  });

  it('asks for another method when the chosen one went away', async () => {
    const cash = methods(method(CASH, 'manual'));
    const { status, body } = await ask(
      '/checkout/pay',
      [json(ready()), cash.clone(), cash.clone()],
      { form },
    );
    expect(status).toBe(422);
    expect(body).toContain('This payment method is no longer available.');
  });

  it('leads to the order when another tab placed it', async () => {
    const done = problem(409, 'conflict', { meta: { reason: 'completed' } });
    const { location } = await ask(
      '/checkout/pay',
      [json(ready()), methods(method(CARD, 'redirect')), done, completed()],
      { form },
    );
    expect(location).toBe(`/orders/${ORDER_TOKEN}`);
  });

  it('leads to the cart while something in it cannot be bought', async () => {
    const { body } = await ask('/checkout', [
      json(ready({ checkoutReady: false })),
      methods(method(CARD, 'redirect')),
    ]);
    expect(body).toContain('Change your cart to continue.');
    expect(body).not.toContain('action="/checkout/pay"');
  });
});

describe('coming back from the provider (P4.7.3, P4.7.8)', () => {
  const back = `/checkout/return?payment=${PAYMENT}&Status=NOK`;

  it('asks the API what became of the payment, whatever the address says', async () => {
    const { location, cookies, calls } = await ask(back, [completed()]);
    expect(calls).toEqual([
      {
        route: 'POST cart/complete',
        body: { paymentSessionId: PAYMENT, returnQuery: `payment=${PAYMENT}&Status=NOK` },
      },
    ]);
    expect([location, cookies]).toEqual([`/orders/${ORDER_TOKEN}`, [CLEARED]]);
  });

  it('waits while there is no outcome, ever less often, and stops by itself', async () => {
    const pending = json({ status: 'pending', order: null });
    const first = await ask(back, [pending.clone()]);
    expect(first.status).toBe(200);
    expect(first.body).toContain(`content="2;url=/checkout/return?payment=${PAYMENT}&amp;try=1"`);
    const later = await ask(`${back}&try=20`, [pending.clone()]);
    expect(later.body).toContain('content="10;url=');
    const last = await ask(`${back}&try=9999`, [pending.clone()]);
    expect(last.body).not.toContain('http-equiv');
    expect(last.body).toContain('Check again');
  });

  it('waits too when something fails: the shopper may have paid', async () => {
    const away = await ask(back, [problem(503, 'provider_unavailable')]);
    const broken = await ask(back, [new TypeError('fetch failed')]);
    for (const { status, body, failures } of [away, broken]) {
      expect(status).toBe(200);
      expect(body).toContain('Confirming your payment');
      expect(failures).toHaveLength(1);
    }
  });

  it.each([
    ['failed', 'declined', 'did not go through'],
    ['expired', 'expired', 'The time to pay ran out.'],
    ['canceled', 'canceled', 'The payment was not completed'],
    ['order_impossible', 'refunded', 'your payment is being returned'],
  ])('says that it %s, with the cart as it was', async (providerCode, word, text) => {
    const failed = await ask(back, [problem(402, 'payment_failed', { meta: { providerCode } })]);
    expect([failed.location, failed.cookies]).toEqual([`/checkout?problem=${word}`, []]);
    const { body } = await ask(`/checkout?problem=${word}`, [
      json(ready()),
      methods(method(CARD, 'redirect')),
    ]);
    expect(body).toContain(text);
    expect(body).toContain('>Pay €27.25</button>');
  });

  it('knows nothing in another browser', async () => {
    const other = await ask(back, [], { cookie: '' });
    const foreign = await ask(back, [problem(404, 'not_found')]);
    const none = await ask('/checkout/return');
    for (const { status, body } of [other, foreign, none]) {
      expect(status).toBe(404);
      expect(body).toContain('We cannot find this checkout');
    }
  });
});

it('changes nothing for what a gateway posts to the return address', async () => {
  const { status, calls } = await ask('/checkout/return?session=ps_1', [], {
    form: { success: '1', trackId: '1' },
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  expect([status, calls]).toEqual([204, []]);
});

describe('the order’s page (P4.7.6)', () => {
  const [line] = cartBody().lines;
  if (line === undefined) throw new Error('The cart has a line');
  const ORDER: OrderBody = {
    name: '#1001',
    placedAt: '2026-12-22T10:00:00.000Z',
    status: 'open',
    financialStatus: 'pending',
    fulfillmentStatus: 'unfulfilled',
    test: false,
    email: 'ada@example.test',
    phone: '030 1',
    note: 'Ring <twice>',
    lines: [
      {
        title: 'Mug',
        variantTitle: 'Blue',
        quantity: 2,
        variantId: null,
        properties: [],
        image: line.image,
        unitPrice: eur(1_000),
        subtotal: eur(2_000),
        discount: eur(200),
        total: eur(1_800),
      },
    ],
    discounts: [{ code: 'TEN', title: '', amount: eur(200) }],
    shipping: { title: 'Standard', amount: eur(490), method: 'shipping', instructions: '' },
    taxes: [{ title: 'MwSt', rate: '19', amount: eur(435) }],
    totals: {
      subtotal: eur(2_000),
      discountTotal: eur(200),
      shippingTotal: eur(490),
      taxTotal: eur(435),
      total: eur(2_725),
      refunded: eur(0),
      taxesIncluded: false,
    },
    fulfillments: [],
    shippingAddress: ADDRESS,
    billingAddress: null,
    payment: { name: 'Bank transfer', instructions: 'IBAN\nDE00' },
  };

  async function order(answer: Response | Error) {
    const { api, calls } = fakeApi([answer]);
    const failures: unknown[] = [];
    const response = await orderResponse(
      { api, look: look(), onFailure: (error) => failures.push(error) },
      ORDER_TOKEN,
    );
    return { ...(await seen(response)), calls, failures };
  }

  it('shows the order as it was placed, and tells its address to nobody', async () => {
    const { status, body, headers, calls } = await order(json(ORDER));
    expect(status).toBe(200);
    expect(routes(calls)).toEqual([`GET /orders/${ORDER_TOKEN}`]);
    expect(headers.get('referrer-policy')).toBe('no-referrer');
    for (const text of [
      'Order #1001',
      'Waiting for payment',
      'IBAN\nDE00',
      'Being prepared',
      'Ring &lt;twice&gt;',
      'Same as the delivery address',
      'MwSt (19%)',
      'Discount (TEN)',
      'Shipping (Standard)',
      '€27.25',
    ]) {
      expect(body).toContain(text);
    }
    expect(body).not.toContain('<script');
  });

  it('says when an order can be collected, and where (FUL-004)', async () => {
    const { body } = await order(
      json({
        ...ORDER,
        fulfillmentStatus: 'fulfilled',
        shipping: {
          title: 'Collect in store',
          amount: eur(0),
          method: 'pickup',
          instructions: 'Marktplatz 1\nEvery day',
        },
        fulfillments: [
          {
            shippedAt: '2026-12-23T09:00:00.000Z',
            trackingCompany: '',
            trackingNumber: '',
            trackingUrl: '',
            lines: [{ title: 'Mug', variantTitle: 'Blue', quantity: 2 }],
          },
        ],
      }),
    );
    expect(body).toContain('Ready to collect');
    expect(body).toContain('Marktplatz 1\nEvery day');
    expect(body).toContain('Ready since December 23, 2026');
    expect(body).not.toContain('On its way');
  });

  it('shows other orders as they are', async () => {
    const { body } = await order(
      json({
        ...ORDER,
        status: 'cancelled',
        financialStatus: 'paid',
        fulfillmentStatus: 'not_required',
        test: true,
        phone: '',
        note: '',
        discounts: [],
        shipping: { title: 'Pickup', amount: eur(0) },
        billingAddress: { ...ADDRESS, lastName: 'Byron' },
        totals: { ...ORDER.totals, taxesIncluded: true },
      }),
    );
    for (const text of [
      'This order was cancelled.',
      'This is a test order',
      'Ada Byron',
      'Including MwSt (19%)',
      'Free',
    ]) {
      expect(body).toContain(text);
    }
    // Nothing of a cancelled order is on its way or being prepared.
    expect(body).not.toContain('Pickup</p>');
    // Paid: how to pay says nothing any more.
    expect(body).not.toContain('IBAN');
    const minimal = { shipping: null, shippingAddress: null, payment: null };
    expect((await order(json({ ...ORDER, ...minimal }))).body).not.toContain('Delivery address');
    const digital = { ...ORDER, ...minimal, fulfillmentStatus: 'not_required' };
    expect((await order(json(digital))).body).toContain('No delivery needed');
    const partly = { ...ORDER, status: 'cancelled', fulfillmentStatus: 'partially_fulfilled' };
    expect((await order(json(partly))).body).toContain('Partly on its way');
  });

  it('says what was sent, where to follow it, and what was given back (P4.9.4)', async () => {
    const shipment = {
      shippedAt: '2026-12-23T10:00:00.000Z',
      trackingCompany: 'DHL <Express>',
      trackingNumber: '1Z',
      trackingUrl: 'https://post.example/1Z?a=1&b=2',
      lines: [{ title: 'Mug', variantTitle: 'Blue', quantity: 1 }],
    };
    const untracked = { trackingCompany: '', trackingNumber: '', trackingUrl: '' };
    const { body } = await order(
      json({
        ...ORDER,
        financialStatus: 'partially_refunded',
        fulfillmentStatus: 'partially_fulfilled',
        totals: { ...ORDER.totals, refunded: eur(1_000) },
        fulfillments: [shipment, { ...shipment, ...untracked }],
      }),
    );
    for (const text of [
      'Partly on its way',
      'Sent on December 23, 2026',
      'DHL &lt;Express&gt;',
      '1 × Mug (Blue)',
      'href="https://post.example/1Z?a=1&amp;b=2" rel="noopener noreferrer nofollow"',
      '€10.00 of this has been refunded.',
    ]) {
      expect(body).toContain(text);
    }
    expect(body.split('Follow the parcel')).toHaveLength(2);
    // Whatever the API says, a link never runs a script.
    const script = { ...shipment, trackingUrl: 'javascript:alert(1)' };
    const unsafe = await order(json({ ...ORDER, fulfillments: [script] }));
    expect(unsafe.body).not.toContain('javascript:');
    expect((await order(json(ORDER))).body).not.toContain('refunded');
  });

  it('says when there is none, and when the platform fails', async () => {
    const none = await order(problem(404, 'not_found'));
    expect([none.status, none.failures]).toEqual([404, []]);
    expect(none.body).toContain('This order cannot be found');
    const failed = await order(new TypeError('fetch failed'));
    expect([failed.status, failed.failures.length]).toEqual([503, 1]);
  });
});

describe('the store’s policies (CNT-005)', () => {
  it('are linked under the checkout, beside which they open', async () => {
    const { body } = await ask('/checkout', [json(cartBody())], {
      policies: ['refund', 'privacy'],
    });
    const footer = /<footer>.*<\/footer>/su.exec(body)?.[0] ?? '';
    expect(footer).toContain('<nav aria-label="Policies">');
    expect([...footer.matchAll(/href="([^"]+)" target="_blank"/gu)].map(([, to]) => to)).toEqual([
      '/policies/refund',
      '/policies/privacy',
    ]);
    expect(footer).toContain('(opens in a new tab)');
  });

  it('leave no trace while there are none', async () => {
    expect((await ask('/checkout', [json(cartBody())])).body).not.toContain('<footer>');
  });
});

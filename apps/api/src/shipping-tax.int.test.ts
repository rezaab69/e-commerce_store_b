// Shipping and tax end to end (P4-WP4 Verify): a merchant configures zones, rates and taxes over
// HTTP, and a matrix of addresses and carts, read from PostgreSQL in the store's unit of work, gets
// the expected rates and tax amounts from the totals engine, as the checkout will (P4-WP7).
import { decodeTypeId, money, type Uuid } from '@sb/core';
import { normalizeAddress } from '@sb/core/addresses';
import { calculateTotals } from '@sb/pricing';
import { etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../test/api-harness.ts';
import { StorefrontCatalog } from './modules/catalog/index.ts';
import { ShippingQuotes } from './modules/shipping/index.ts';
import { StoreTaxes } from './modules/tax/index.ts';
import { UnitOfWork } from './runtime/database/unit-of-work.ts';

let harness: Harness;
let store: Merchant;
let other: Merchant;
/** Variants by name: a taxed lamp of 40.00 and 1.5 kg, an untaxed book, a gift card. */
const variants = new Map<string, string>();

function admin(method: string, path: string, body?: unknown, merchant = store) {
  return harness.call(method, `/admin/v1/stores/${merchant.storeId}${path}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
  });
}

async function created(path: string, body: unknown): Promise<Record<string, unknown>> {
  const reply = await admin('POST', path, body);
  expect(reply.status, reply.text).toBe(201);
  return reply.body;
}

async function setTaxes(body: object): Promise<void> {
  const read = await admin('GET', '/settings/taxes');
  const reply = await harness.call('PATCH', `/admin/v1/stores/${store.storeId}/settings/taxes`, {
    cookie: store.cookie,
    headers: { 'if-match': etagOf(Number(read.body.version)) },
    body,
  });
  expect(reply.status, reply.text).toBe(200);
  expect(reply.body).toMatchObject(body);
}

async function addZone(name: string, countries: object[], rates: object[]): Promise<string> {
  const zone = await created('/shipping/zones', { name, countries });
  for (const rate of rates) await created(`/shipping/zones/${String(zone.id)}/rates`, rate);
  return String(zone.id);
}

beforeAll(async () => {
  harness = await startHarness();
  store = await harness.merchantWithStore('zones');
  other = await harness.merchantWithStore('elsewhere');

  const items = {
    lamp: { price: { amount: 4000 }, weightGrams: 1500, taxable: true, requiresShipping: true },
    book: { price: { amount: 1000 }, weightGrams: 400, taxable: false, requiresShipping: true },
    card: { price: { amount: 5000 }, taxable: true, requiresShipping: false },
  };
  for (const [title, variant] of Object.entries(items)) {
    const product = await created('/products', {
      title,
      status: 'active',
      variants: [{ ...variant, inventoryTracked: false }],
    });
    variants.set(title, String((product.variants as { id: string }[])[0]?.id));
  }

  await addZone(
    'Germany',
    [{ countryCode: 'DE' }],
    [
      { name: 'Standard', kind: 'price_based', price: { amount: 490 }, maxValue: 8000 },
      { name: 'Free', kind: 'price_based', price: { amount: 0 }, minValue: 8000 },
      { name: 'Express', kind: 'flat', price: { amount: 1290 } },
      { name: 'Paused', kind: 'flat', price: { amount: 1 }, isActive: false },
    ],
  );
  await addZone(
    'California',
    [{ countryCode: 'US', regionCodes: ['CA'] }],
    [
      { name: 'Light', kind: 'weight_based', price: { amount: 1500 }, maxValue: 2000 },
      { name: 'Heavy', kind: 'weight_based', price: { amount: 3000 }, minValue: 2000 },
    ],
  );
  const taxes = [
    { countryCode: 'DE', name: 'MwSt', rate: '0.19' },
    { countryCode: 'US', regionCode: 'CA', name: 'State', rate: '0.0725' },
    { countryCode: 'US', regionCode: 'CA', name: 'District', rate: '0.01' },
    { countryCode: 'FR', name: 'TVA', rate: '0.2' },
  ];
  for (const rate of taxes) await created('/taxes/rates', rate);
});

// A fast machine sends the whole file's requests within one window of the limits.
beforeEach(() => harness.resetRateLimits());

afterAll(() => harness.close());

/** What the checkout will do for a cart, a destination and the shopper's cheapest rate. */
async function checkout(
  items: Readonly<Record<string, number>>,
  countryCode: string,
  region: string,
) {
  const units = harness.api.get(UnitOfWork, { strict: false });
  const [catalog, quotes, storeTaxes] = [
    harness.api.get(StorefrontCatalog, { strict: false }),
    harness.api.get(ShippingQuotes, { strict: false }),
    harness.api.get(StoreTaxes, { strict: false }),
  ];
  const destination = normalizeAddress({
    address1: '1 Main St',
    address2: '',
    city: 'Town',
    postalCode: '',
    regionCode: region,
    countryCode,
  });
  return units.run(
    { storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } },
    async () => {
      const ids = Object.keys(items).map((name) => {
        const decoded = decodeTypeId('var', variants.get(name) ?? '');
        if (!decoded.ok) throw new Error(name);
        return [decoded.value, items[name] ?? 0] as const;
      });
      const shown = await catalog.cartVariants(ids.map(([id]) => id));
      const lines = ids.map(([id, quantity]: readonly [Uuid, number]) => {
        const variant = shown.get(id);
        if (variant === undefined) throw new Error(`${id} is not sold`);
        return { ...variant, quantity };
      });
      const priced = lines.map(({ id, quantity, priceAmount, taxable }) => ({
        id,
        quantity,
        taxable,
        unitPrice: money(priceAmount, 'EUR'),
      }));
      const input = { currency: 'EUR' as const, lines: priced, discounts: [] };
      const noTax = { pricesIncludeTax: false, taxShipping: false, rates: [] };
      const goods = calculateTotals({ ...input, shipping: null, tax: noTax });
      if (!goods.ok) throw new Error(goods.error);
      const quote = await quotes.quote(lines, goods.value.subtotal.amount, destination);
      const [cheapest] = quote.kind === 'rates' ? quote.rates : [];
      const totals = calculateTotals({
        ...input,
        shipping:
          cheapest === undefined
            ? null
            : {
                title: cheapest.name,
                code: cheapest.code,
                amount: money(cheapest.amount, 'EUR'),
              },
        tax: await storeTaxes.forSale({
          shipping: quote.kind === 'not_required' ? null : destination,
          billing: destination,
        }),
      });
      if (!totals.ok) throw new Error(totals.error);
      return {
        shipping:
          quote.kind === 'rates'
            ? quote.rates.map(({ name }) => name).join()
            : quote.kind === 'unavailable'
              ? quote.reason
              : quote.kind,
        tax: totals.value.taxLines.map(({ name, amount }) => `${name} ${String(amount.amount)}`),
        total: totals.value.total.amount,
      };
    },
  );
}

type Row = readonly [
  items: Readonly<Record<string, number>>,
  country: string,
  region: string,
  shipping: string,
  tax: readonly string[],
  total: number,
];

describe('the matrix of addresses and carts (P4-WP4 Verify)', () => {
  // 40.00 a lamp; 19% of it is 7.60. The book of 10.00 carries no tax; the card does not ship.
  const EXCLUSIVE: readonly Row[] = [
    [{ lamp: 1 }, 'DE', '', 'Standard,Express', ['MwSt 760'], 5250],
    [{ lamp: 2 }, 'DE', '', 'Free,Express', ['MwSt 1520'], 9520],
    [{ lamp: 1, book: 1 }, 'DE', '', 'Standard,Express', ['MwSt 760'], 6250],
    [{ book: 1 }, 'DE', '', 'Standard,Express', [], 1490],
    [{ card: 1 }, 'DE', '', 'not_required', ['MwSt 950'], 5950],
    [{ lamp: 1 }, 'US', 'California', 'Light', ['District 40', 'State 290'], 5830],
    [{ lamp: 2 }, 'US', 'CA', 'Heavy', ['District 80', 'State 580'], 11_660],
    [{ lamp: 1 }, 'US', 'TX', 'no_zone', [], 4000],
    [{ lamp: 1 }, 'FR', '', 'no_zone', ['TVA 800'], 4800],
    [{ card: 1 }, 'CH', '', 'not_required', [], 5000],
  ];

  it.each(EXCLUSIVE)(
    'prices without tax: %j to %s %s',
    async (items, country, region, shipping, tax, total) => {
      await expect(checkout(items, country, region)).resolves.toEqual({ shipping, tax, total });
    },
  );

  it('prices with tax, shipping taxed too', async () => {
    await setTaxes({ pricesIncludeTax: true, taxShipping: true });
    // 40.00 − round(40.00 ÷ 1.19) = 6.39, and 4.90 − round(4.90 ÷ 1.19) = 0.78.
    await expect(checkout({ lamp: 1 }, 'DE', '')).resolves.toEqual({
      shipping: 'Standard,Express',
      tax: ['MwSt 717'],
      total: 4490,
    });
    await setTaxes({ pricesIncludeTax: false });
    // 19% of 4.90 is 0.93.
    await expect(checkout({ lamp: 1 }, 'DE', '')).resolves.toMatchObject({
      tax: ['MwSt 853'],
      total: 5343,
    });
    await setTaxes({ taxShipping: false });
  });
});

describe('the cart (TAX-001)', () => {
  it('says whether its prices include tax', async () => {
    const key = await created('/publishable-keys', { name: 'Test' });
    const cartOf = async () => {
      const cart = await harness.call('POST', '/storefront/v1/carts', {
        headers: { [PUBLISHABLE_KEY_HEADER]: String(key.key) },
        body: { lines: [{ variantId: variants.get('lamp'), quantity: 1 }] },
      });
      expect(cart.status, cart.text).toBe(201);
      return cart.body;
    };
    await expect(cartOf()).resolves.toMatchObject({ totals: { taxesIncluded: false } });
    await setTaxes({ pricesIncludeTax: true });
    await expect(cartOf()).resolves.toMatchObject({ totals: { taxesIncluded: true } });
    await setTaxes({ pricesIncludeTax: false });
  });
});

describe('the configuration over HTTP', () => {
  it('keeps a country in one zone, also when two are made at once', async () => {
    const body = { name: 'Alps', countries: [{ countryCode: 'CH' }] };
    const replies = await Promise.all([1, 2, 3].map(() => admin('POST', '/shipping/zones', body)));
    expect(replies.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
    const zone = replies.find(({ status }) => status === 201)?.body;
    const path = `/shipping/zones/${String(zone?.id)}`;
    const moved = await admin('PATCH', path, { countries: [{ countryCode: 'DE' }] });
    expect(moved.body).toMatchObject({
      code: 'conflict',
      errors: [{ path: 'countries[0].countryCode', code: 'taken' }],
    });
    expect((await admin('DELETE', path)).status).toBe(204);
    expect((await admin('GET', path)).status).toBe(404);
  });

  it('lists zones and tax rates a page at a time, in order', async () => {
    const names: string[] = [];
    let cursor = '';
    do {
      const page = await admin('GET', `/shipping/zones?limit=1${cursor}`);
      names.push(...(page.body.data as { name: string }[]).map(({ name }) => name));
      const { nextCursor } = page.body.page as { nextCursor: string | null };
      cursor = nextCursor === null ? '' : `&cursor=${encodeURIComponent(nextCursor)}`;
    } while (cursor !== '');
    expect(names).toEqual(['Germany', 'California']);

    const first = await admin('GET', '/taxes/rates?limit=2');
    const { nextCursor } = first.body.page as { nextCursor: string };
    const rest = await admin('GET', `/taxes/rates?cursor=${encodeURIComponent(nextCursor)}`);
    const listed = [first, rest].flatMap(({ body }) => body.data as { name: string }[]);
    expect(listed.map(({ name }) => name)).toEqual(['MwSt', 'TVA', 'District', 'State']);
  });

  it('refuses a second rate of a name, and a region of another country', async () => {
    const again = { countryCode: 'DE', name: 'MwSt', rate: '0.07' };
    expect((await admin('POST', '/taxes/rates', again)).status).toBe(409);
    const misplaced = { ...again, regionCode: 'CA' };
    expect((await admin('POST', '/taxes/rates', misplaced)).status).toBe(422);
    const { body } = await admin('POST', '/taxes/rates', { ...again, name: 'Reduced' });
    const path = `/taxes/rates/${String(body.id)}`;
    expect((await admin('PATCH', path, { name: 'MwSt' })).status).toBe(409);
    expect((await admin('PATCH', path, { rate: '0.05' })).body).toMatchObject({ rate: '0.05' });
    expect((await admin('DELETE', path)).status).toBe(204);
  });

  it('changes and deletes a rate of a zone', async () => {
    const zoneId = await addZone(
      'Nordics',
      [{ countryCode: 'SE' }],
      [{ name: 'Post', kind: 'flat', price: { amount: 900 }, deliveryEstimate: '2–4 days' }],
    );
    const { body } = await admin('GET', `/shipping/zones/${zoneId}/rates`);
    const [rate] = body.data as { id: string }[];
    const path = `/shipping/rates/${String(rate?.id)}`;
    const changed = await admin('PATCH', path, { kind: 'weight_based', maxValue: 500 });
    expect(changed.body).toMatchObject({ price: { amount: 900 }, minValue: 0, maxValue: 500 });
    expect((await admin('PATCH', path, { minValue: 500 })).status).toBe(422);
    expect((await admin('DELETE', path)).status).toBe(204);
    expect((await admin('DELETE', `/shipping/zones/${zoneId}`)).status).toBe(204);
  });

  it('is each store’s own', async () => {
    expect((await admin('GET', '/shipping/zones', undefined, other)).body.data).toEqual([]);
    expect((await admin('GET', '/taxes/rates', undefined, other)).body.data).toEqual([]);
  });
});

import type { AppError, Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { cartTestbed } from '../test-support/testbed.ts';
import type { PreparedInput, PreparedLine } from './prepared.ts';

const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-00000000ffff' as Uuid;
const DAY = 86_400_000;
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
const ENGRAVING: PreparedLine = {
  variantId: null,
  title: 'Engraving',
  priceAmount: 700,
  taxable: true,
  requiresShipping: false,
  quantity: 2,
};

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function setup() {
  const bed = cartTestbed();
  const shirt = bed.addVariant(1_999, { available: 3, limited: true });
  const input = (change: Partial<PreparedInput> = {}): PreparedInput => ({
    currencyCode: 'EUR',
    customerId: null,
    email: 'ada@example.com',
    phone: '',
    shippingAddress: null,
    billingAddress: null,
    note: null,
    lines: [{ variantId: shirt, priceAmount: 1_500, quantity: 1 }, ENGRAVING],
    shipping: null,
    ...change,
  });
  const key = (cartId: Uuid) => ({ cartId, token: `link-${cartId}` });
  return { bed, input, key, shirt };
}

describe('a cart staff prepare (ORD-008; P6.7.3)', () => {
  it('has their prices and items, and those of the catalog where they set none', async () => {
    const { bed, input, shirt } = setup();
    const { cart, lines, totals } = valueOf(
      await bed.prepared.create(
        input({
          lines: [
            { variantId: shirt, priceAmount: 1_500, quantity: 1 },
            { variantId: shirt, priceAmount: null, quantity: 1 },
            ENGRAVING,
          ],
        }),
      ),
    );

    expect(cart).toMatchObject({ isPrepared: true, email: 'ada@example.com', status: 'active' });
    expect(lines.map(({ amounts }) => amounts.unitPrice.amount)).toEqual([1_500, 1_999, 700]);
    expect(totals.total.amount).toBe(1_500 + 1_999 + 1_400);
    expect(lines[2]).toMatchObject({
      variant: { productTitle: 'Engraving', requiresShipping: false },
      availability: { available: true },
    });
    // The store's own price stays when the catalog's changes; the other follows it.
    const variant = bed.variants.get(shirt);
    if (variant !== undefined) bed.variants.set(shirt, { ...variant, priceAmount: 2_500 });
    const later = valueOf(await bed.prepared.view(cart.id));
    expect(later.lines.map(({ amounts }) => amounts.unitPrice.amount)).toEqual([1_500, 2_500, 700]);
  });

  it('gives no discount, and costs the shipping agreed on, wherever it goes', async () => {
    const { bed, input } = setup();
    bed.automatic.push({ bps: 5_000, combines: true });
    const view = valueOf(
      await bed.prepared.create(input({ shipping: { name: 'By courier', amount: 300 } })),
    );
    expect(view.discounts).toEqual([]);
    expect(view.shippingRate).toMatchObject({ code: 'fixed', name: 'By courier', amount: 300 });
    expect(view.totals.total.amount).toBe(1_500 + 1_400 + 300);
  });

  it('opens by its link alone, whose first use is kept', async () => {
    const { bed, input, key } = setup();
    const { cart } = valueOf(await bed.prepared.create(input()));

    expect(await bed.useCases.get({ cartId: cart.id, token: 'token-1' })).toMatchObject({
      error: { code: 'not_found' },
    });
    valueOf(await bed.useCases.get(key(cart.id)));
    expect(bed.carts.carts.get(cart.id)?.recoveryOpenedAt).toEqual(bed.now());
    // A new link once the platform's keys changed.
    await bed.carts.setLinkToken(cart.id, 'hash:older');
    const stored = valueOf(await bed.prepared.view(cart.id)).cart;
    expect(await bed.links.openingToken(stored)).toBe(`link-${cart.id}`);
    valueOf(await bed.useCases.get(key(cart.id)));
  });

  it('lets its customer say where it goes, but not change what is in it', async () => {
    const { bed, input, key, shirt } = setup();
    bed.rates.push({ code: 'standard', amount: 490, minimum: 0 });
    const { cart, lines } = valueOf(await bed.prepared.create(input()));
    const own = key(cart.id);
    const line = lines[0]?.line.id ?? NOBODY;
    const refused = { ok: false, error: { code: 'conflict', meta: { reason: 'prepared' } } };

    expect(
      await bed.useCases.addLine(own, { variantId: shirt, quantity: 1, properties: [] }),
    ).toMatchObject(refused);
    expect(await bed.useCases.updateLine(own, line, { quantity: 2 })).toMatchObject(refused);
    expect(await bed.useCases.removeLine(own, line)).toMatchObject(refused);
    expect(await bed.useCases.applyDiscountCode(own, 'TEN')).toMatchObject(refused);
    expect(await bed.useCases.removeDiscountCode(own, 'TEN')).toMatchObject(refused);

    valueOf(await bed.useCases.update(own, { shippingAddress: ADDRESS, phone: '1' }));
    const chosen = valueOf(await bed.useCases.selectShippingRate(own, 'standard'));
    expect(chosen.totals.total.amount).toBe(1_500 + 1_400 + 490);
  });

  it('stays for as long as its draft, and is nobody’s basket', async () => {
    const { bed, input } = setup();
    const customerId = NOBODY;
    const { cart } = valueOf(await bed.prepared.create(input({ customerId })));

    bed.advance(200 * DAY);
    await bed.cleanup.batch();
    valueOf(await bed.prepared.view(cart.id));
    expect(await bed.useCases.claim(customerId, null)).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('is replaced as a whole, but not while it is paid for nor once it was', async () => {
    const { bed, input } = setup();
    const { cart } = valueOf(await bed.prepared.create(input()));
    const changed = valueOf(
      await bed.prepared.replace(cart.id, input({ lines: [ENGRAVING], email: null })),
    );
    expect(changed.lines.map(({ line }) => line.productTitle)).toEqual(['Engraving']);
    expect(changed.cart).toMatchObject({ email: null, version: 2 });

    await bed.carts.lock(cart.id, { paymentSessionId: NOBODY }, bed.now());
    const busy = { error: { code: 'conflict', meta: { reason: 'being_paid' } } };
    expect(await bed.prepared.replace(cart.id, input())).toMatchObject(busy);
    expect(await bed.prepared.delete(cart.id)).toMatchObject(busy);
    await bed.carts.complete(cart.id, bed.now());
    const done = { error: { code: 'conflict', meta: { reason: 'completed' } } };
    expect(await bed.prepared.replace(cart.id, input())).toMatchObject(done);
    expect(await bed.links.summaryOf(cart.id)).toBeNull();
  });

  it('refuses what shoppers cannot buy, and addresses that do not exist', async () => {
    const { bed, input } = setup();
    expect(
      await bed.prepared.create(
        input({ lines: [ENGRAVING, { variantId: NOBODY, priceAmount: null, quantity: 1 }] }),
      ),
    ).toMatchObject({ error: { issues: [{ path: 'lines[1].variantId', code: 'unavailable' }] } });
    expect(
      await bed.prepared.create(input({ shippingAddress: { ...ADDRESS, city: '' } })),
    ).toMatchObject({ error: { issues: [{ path: 'shippingAddress.city' }] } });
  });

  it('is no cart of a shopper for staff, and none of staff for a shopper’s', async () => {
    const { bed, shirt } = setup();
    const shopper = valueOf(
      await bed.useCases.create({
        currencyCode: 'EUR',
        lines: [{ variantId: shirt, quantity: 1, properties: [] }],
        note: null,
        attributes: [],
      }),
    );
    const { id } = shopper.view.cart;
    expect(await bed.prepared.view(id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await bed.prepared.delete(id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await bed.links.summaryOf(id)).toBeNull();
  });

  it('is summed up for the email with its link', async () => {
    const { bed, input } = setup();
    const { cart } = valueOf(await bed.prepared.create(input()));
    expect(await bed.links.summaryOf(cart.id)).toMatchObject({
      token: `link-${cart.id}`,
      lines: [
        { title: 'Shirt', quantity: 1, total: { amount: 1_500, currency: 'EUR' } },
        { title: 'Engraving', quantity: 2, total: { amount: 1_400 } },
      ],
    });
  });
});

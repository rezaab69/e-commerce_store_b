// The cart's body: identifiers as TypeIDs, money in the cart's currency, a line's image, a line
// that is no longer sold by its last titles, and notices.
import { Cart } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { CartView } from '../application/carts.ts';
import { cartTestbed } from '../test-support/testbed.ts';
import { cartBody, imageIdsOf, shippingOfferBody } from './cart-bodies.ts';

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

async function cartWithTwoLines() {
  const bed = cartTestbed();
  const [mug, lamp] = [bed.addVariant(800), bed.addVariant(2_500)];
  const { view, token } = value(
    await bed.useCases.create({
      currencyCode: 'EUR',
      lines: [
        { variantId: mug, quantity: 2, properties: [{ name: 'Engraving', value: 'Ada' }] },
        { variantId: lamp, quantity: 1, properties: [] },
      ],
      note: 'Gift',
      attributes: [{ name: 'source', value: 'poster' }],
    }),
  );
  return { bed, mug, lamp, key: { cartId: view.cart.id, token }, view };
}

describe('a cart’s body', () => {
  it('matches its contract, with the store’s amounts and no secret', async () => {
    const { view, mug } = await cartWithTwoLines();
    const body = cartBody(view, new Map());

    expect(Cart.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      currency: 'EUR',
      note: 'Gift',
      attributes: [{ name: 'source', value: 'poster' }],
      itemCount: 3,
      checkoutReady: true,
      notices: [],
      totals: { total: { amount: 4_100, currency: 'EUR' }, shippingTotal: null },
    });
    expect(body.lines[0]).toMatchObject({
      variantId: encodeTypeId(ID_PREFIXES.variant, mug),
      quantity: 2,
      unitPrice: { amount: 800, currency: 'EUR' },
      total: { amount: 1_600, currency: 'EUR' },
      image: null,
    });
    expect(JSON.stringify(body)).not.toContain(view.cart.tokenHash);
  });

  it('shows its code, what it takes off, and what it lacks when it does not apply', async () => {
    const { bed, key } = await cartWithTwoLines();
    bed.discounts.set('TEN', { bps: 1_000, minimum: 0 });
    const applied = cartBody(value(await bed.useCases.applyDiscountCode(key, 'ten')), new Map());
    expect(Cart.parse(applied)).toEqual(applied);
    expect(applied.discounts).toMatchObject([
      { code: 'TEN', applicable: true, reason: null, amount: { amount: 410, currency: 'EUR' } },
    ]);
    bed.discounts.set('TEN', { bps: 1_000, minimum: 9_000 });
    const short = cartBody(value(await bed.useCases.get(key)), new Map());
    expect(Cart.parse(short)).toEqual(short);
    expect(short.discounts).toMatchObject([
      {
        applicable: false,
        reason: 'minimum_subtotal',
        minimumSubtotal: { amount: 9_000, currency: 'EUR' },
        amount: { amount: 0 },
      },
    ]);
  });

  it('shows a line no longer sold by its last titles, and says so once', async () => {
    const { bed, mug, key } = await cartWithTwoLines();
    bed.variants.delete(mug);
    const body = cartBody(value(await bed.useCases.get(key)), new Map());

    expect(Cart.parse(body)).toEqual(body);
    expect(body.checkoutReady).toBe(false);
    expect(body.lines[0]).toMatchObject({
      productHandle: null,
      sku: null,
      options: [],
      availability: { available: false, reason: 'unavailable' },
    });
    expect(body.lines[0]?.productTitle).not.toBe('');
    expect(body.notices).toEqual([
      expect.objectContaining({ code: 'availability_changed', lineId: body.lines[0]?.id }),
    ]);
  });

  it('tells a price that changed, before and after', async () => {
    const { bed, lamp, key } = await cartWithTwoLines();
    const variant = bed.variants.get(lamp);
    if (variant === undefined) throw new Error('The lamp is sold');
    bed.variants.set(lamp, { ...variant, priceAmount: 3_000, compareAtAmount: 3_500 });
    const body = cartBody(value(await bed.useCases.get(key)), new Map());

    expect(body.notices).toEqual([
      {
        code: 'price_changed',
        lineId: body.lines[1]?.id,
        previousPrice: { amount: 2_500, currency: 'EUR' },
        price: { amount: 3_000, currency: 'EUR' },
      },
    ]);
    expect(body.lines[1]?.compareAtPrice).toEqual({ amount: 3_500, currency: 'EUR' });
  });

  it('asks for each image once', async () => {
    const { view } = await cartWithTwoLines();
    const imageId = '0193a9c4-1a2b-7c3d-8e4f-0000000000aa' as Uuid;
    const pictured = {
      ...view,
      lines: view.lines.map((line) => ({
        ...line,
        variant: line.variant === undefined ? line.variant : { ...line.variant, imageId },
      })),
    } as CartView;
    expect(imageIdsOf(pictured)).toEqual([imageId]);
    expect(imageIdsOf(view)).toEqual([]);
  });
});

describe('what a cart ships with', () => {
  it('lists the rates with the chosen one, or why there is none', async () => {
    const { bed, key } = await cartWithTwoLines();
    expect(shippingOfferBody(value(await bed.useCases.get(key)))).toEqual({
      status: 'address_needed',
      rates: [],
    });
    const address = {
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
    const without = value(await bed.useCases.update(key, { shippingAddress: address }));
    expect(shippingOfferBody(without).status).toBe('no_rate');
    bed.rates.push({ code: 'std', amount: 490, minimum: 0 });

    const chosen = value(await bed.useCases.selectShippingRate(key, 'std'));

    expect(shippingOfferBody(chosen)).toEqual({
      status: 'available',
      rates: [
        {
          code: 'std',
          name: 'std',
          amount: { amount: 490, currency: 'EUR' },
          deliveryEstimate: '',
          selected: true,
          method: 'shipping',
          instructions: '',
        },
      ],
    });
    const body = cartBody(chosen, new Map());
    expect(Cart.parse(body)).toEqual(body);
    expect(body).toMatchObject({
      shippingAddress: address,
      shippingRate: { code: 'std' },
      totals: { shippingTotal: { amount: 490 } },
    });
  });
});

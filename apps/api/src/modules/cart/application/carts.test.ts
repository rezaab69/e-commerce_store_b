import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { CART_LIMITS, mergeLines } from '../domain/cart.ts';
import { cartTestbed } from '../test-support/testbed.ts';
import type { CartKey, CartView } from './carts.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const UNKNOWN = '0193a9c4-1a2b-7c3d-8e4f-0000000fffff' as Uuid;

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

function errorOf(result: { ok: boolean; error?: { code: string } }): string | undefined {
  return result.ok ? undefined : result.error?.code;
}

function lineIdAt(view: CartView, index: number): Uuid {
  const id = view.lines[index]?.line.id;
  if (id === undefined) throw new Error(`The cart has no line ${String(index)}`);
  return id;
}

function quantities(view: CartView): number[] {
  return view.lines.map(({ line }) => line.quantity);
}

async function newCart(bed: ReturnType<typeof cartTestbed>): Promise<CartKey> {
  const created = value(
    await bed.useCases.create({ currencyCode: 'EUR', lines: [], note: null, attributes: [] }),
  );
  return { cartId: created.view.cart.id, token: created.token };
}

describe('a cart without signing in (CRT-001)', () => {
  it('is created with its lines and a token, and found again with it only', async () => {
    const bed = cartTestbed();
    const shirt = bed.addVariant(1999);
    const created = value(
      await bed.useCases.create({
        currencyCode: 'EUR',
        lines: [
          { variantId: shirt, quantity: 1, properties: [] },
          { variantId: shirt, quantity: 2, properties: [] },
        ],
        note: 'Gift',
        attributes: [{ name: 'source', value: 'instagram' }],
      }),
    );

    expect(quantities(created.view)).toEqual([3]);
    expect(created.view.totals.total.amount).toBe(5997);
    expect(bed.carts.carts.get(created.view.cart.id)?.tokenHash).toBe(`hash:${created.token}`);
    const key = { cartId: created.view.cart.id, token: created.token };
    expect(value(await bed.useCases.get(key)).cart.note).toBe('Gift');
    expect(errorOf(await bed.useCases.get({ ...key, token: 'wrong' }))).toBe('not_found');
    expect(errorOf(await bed.useCases.get({ ...key, cartId: UNKNOWN }))).toBe('not_found');
  });

  it('lives 30 days after the last visit, and a visit moves that on', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);

    bed.advance(20 * DAY_MS);
    const visited = value(await bed.useCases.get(key));
    expect(visited.cart.expiresAt).toEqual(new Date(bed.now().getTime() + 30 * DAY_MS));
    bed.advance(29 * DAY_MS);
    expect(value(await bed.useCases.get(key)).cart.id).toBe(key.cartId);
    bed.advance(31 * DAY_MS);
    expect(errorOf(await bed.useCases.get(key))).toBe('not_found');
  });

  it('does not write on a read when nothing changed and the expiry is recent', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);
    const locks = bed.carts.locks;

    await bed.useCases.get(key);

    expect(bed.carts.locks).toBe(locks);
  });
});

describe('lines (P4.2.2, P4.2.3)', () => {
  it('are added, merged by variant and properties, changed and removed', async () => {
    const bed = cartTestbed();
    const shirt = bed.addVariant(1000);
    const key = await newCart(bed);
    const engraving = [{ name: 'Engraving', value: 'Ada' }];

    value(await bed.useCases.addLine(key, { variantId: shirt, quantity: 1, properties: [] }));
    value(await bed.useCases.addLine(key, { variantId: shirt, quantity: 2, properties: [] }));
    const added = value(
      await bed.useCases.addLine(key, { variantId: shirt, quantity: 1, properties: engraving }),
    );
    expect(quantities(added)).toEqual([3, 1]);
    expect(added.cart.version).toBe(4);

    const [plain, engraved] = [lineIdAt(added, 0), lineIdAt(added, 1)];
    const changed = value(await bed.useCases.updateLine(key, plain, { quantity: 5 }));
    expect(quantities(changed)).toEqual([5, 1]);
    // Properties that match the other line merge the two.
    const merged = value(await bed.useCases.updateLine(key, engraved, { properties: [] }));
    expect(quantities(merged)).toEqual([6]);
    const removed = value(await bed.useCases.removeLine(key, plain));
    expect(removed.lines).toEqual([]);
    expect(removed.totals.total.amount).toBe(0);
    expect(errorOf(await bed.useCases.removeLine(key, plain))).toBe('not_found');
  });

  it('refuse a variant shoppers cannot buy', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);

    const refused = await bed.useCases.addLine(key, {
      variantId: UNKNOWN,
      quantity: 1,
      properties: [],
    });

    expect(refused.ok ? null : [refused.error.code, refused.error.issues[0]?.path]).toEqual([
      'validation_error',
      'variantId',
    ]);
  });

  it('hold no more of a variant that stops selling than is available, over all its lines', async () => {
    const bed = cartTestbed();
    const mug = bed.addVariant(800, { available: 3, limited: true });
    const key = await newCart(bed);

    value(await bed.useCases.addLine(key, { variantId: mug, quantity: 2, properties: [] }));
    const refused = await bed.useCases.addLine(key, {
      variantId: mug,
      quantity: 2,
      properties: [{ name: 'Gift wrap', value: 'yes' }],
    });
    expect(refused.ok ? null : [refused.error.code, refused.error.meta]).toEqual([
      'insufficient_stock',
      { available: 1 },
    ]);
    const view = value(
      await bed.useCases.addLine(key, {
        variantId: mug,
        quantity: 1,
        properties: [{ name: 'Gift wrap', value: 'yes' }],
      }),
    );
    expect(quantities(view)).toEqual([2, 1]);
    expect(view.lines.every(({ availability }) => availability.available)).toBe(true);
  });

  it('accept a smaller quantity whatever the stock', async () => {
    const bed = cartTestbed();
    const mug = bed.addVariant(800, { available: 5, limited: true });
    const key = await newCart(bed);
    const added = value(
      await bed.useCases.addLine(key, { variantId: mug, quantity: 5, properties: [] }),
    );
    bed.stock.set(mug, { available: 1, limited: true });
    const lineId = lineIdAt(added, 0);

    expect(errorOf(await bed.useCases.updateLine(key, lineId, { quantity: 4 }))).toBe(undefined);
    expect(errorOf(await bed.useCases.updateLine(key, lineId, { quantity: 5 }))).toBe(
      'insufficient_stock',
    );
  });

  it('stop at 100 lines', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);
    const variant = bed.addVariant(100);
    for (let n = 0; n < 100; n += 1) {
      value(
        await bed.useCases.addLine(key, {
          variantId: variant,
          quantity: 1,
          properties: [{ name: 'n', value: String(n) }],
        }),
      );
    }

    const refused = await bed.useCases.addLine(key, {
      variantId: variant,
      quantity: 1,
      properties: [{ name: 'n', value: 'one more' }],
    });

    expect(refused.ok ? null : refused.error.issues[0]?.path).toBe('lines');
  });
});

describe('a note and attributes (CRT-005)', () => {
  it('are changed, and kept when not sent', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);

    value(await bed.useCases.update(key, { note: 'Leave at the door' }));
    const view = value(
      await bed.useCases.update(key, { attributes: [{ name: 'gift', value: 'yes' }] }),
    );

    expect([view.cart.note, view.cart.attributes]).toEqual([
      'Leave at the door',
      [{ name: 'gift', value: 'yes' }],
    ]);
    expect(value(await bed.useCases.update(key, { note: null })).cart.note).toBeNull();
  });

  it('cannot change on a completed or locked cart', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);
    const stored = bed.carts.carts.get(key.cartId);
    if (stored === undefined) throw new Error('no cart');

    bed.carts.carts.set(key.cartId, { ...stored, status: 'locked' });
    expect(errorOf(await bed.useCases.update(key, { note: 'x' }))).toBe('cart_locked');
    bed.carts.carts.set(key.cartId, { ...stored, status: 'completed' });
    expect(errorOf(await bed.useCases.update(key, { note: 'x' }))).toBe('conflict');
    expect(value(await bed.useCases.get(key)).cart.status).toBe('completed');
  });
});

describe('recalculation on read (P4.2.5)', () => {
  it('answers live prices, tells a change once, and keeps it as seen', async () => {
    const bed = cartTestbed();
    const shirt = bed.addVariant(1000);
    const key = await newCart(bed);
    value(await bed.useCases.addLine(key, { variantId: shirt, quantity: 2, properties: [] }));
    const variant = bed.variants.get(shirt);
    if (variant === undefined) throw new Error('no variant');
    bed.variants.set(shirt, { ...variant, priceAmount: 1200 });

    const first = value(await bed.useCases.get(key));
    const second = value(await bed.useCases.get(key));

    expect(first.totals.total.amount).toBe(2400);
    expect(first.notices).toMatchObject([
      { code: 'price_changed', previousAmount: 1000, amount: 1200 },
    ]);
    expect(second.notices).toEqual([]);
    expect(second.totals.total.amount).toBe(2400);
  });

  it('flags a line no longer sold, leaves it out of the totals, and lets it be removed', async () => {
    const bed = cartTestbed();
    const shirt = bed.addVariant(1000);
    const mug = bed.addVariant(500);
    const key = await newCart(bed);
    value(await bed.useCases.addLine(key, { variantId: shirt, quantity: 1, properties: [] }));
    value(await bed.useCases.addLine(key, { variantId: mug, quantity: 1, properties: [] }));
    bed.variants.delete(shirt);

    const view = value(await bed.useCases.get(key));

    expect(view.lines[0]?.availability).toEqual({
      available: false,
      reason: 'unavailable',
      quantityAvailable: 0,
    });
    expect(view.lines[0]?.amounts.unitPrice.amount).toBe(1000);
    expect(view.totals.total.amount).toBe(500);
    expect(view.notices.map(({ code }) => code)).toEqual(['availability_changed']);
    // Increasing it is refused; removing it is not.
    const lineId = lineIdAt(view, 0);
    expect(errorOf(await bed.useCases.updateLine(key, lineId, { quantity: 2 }))).toBe(
      'validation_error',
    );
    expect(value(await bed.useCases.removeLine(key, lineId)).lines).toHaveLength(1);
  });

  it('tells stock that fell below a line', async () => {
    const bed = cartTestbed();
    const mug = bed.addVariant(800, { available: 4, limited: true });
    const key = await newCart(bed);
    value(await bed.useCases.addLine(key, { variantId: mug, quantity: 3, properties: [] }));
    bed.stock.set(mug, { available: 2, limited: true });

    const view = value(await bed.useCases.get(key));

    expect(view.lines[0]?.availability).toEqual({
      available: false,
      reason: 'insufficient_stock',
      quantityAvailable: 2,
    });
    expect(view.notices.map(({ code }) => code)).toEqual(['availability_changed']);
  });
});

describe('the nightly cleanup (P4.2.1)', () => {
  it('deletes expired carts, and keeps abandoned checkouts 90 days', async () => {
    const bed = cartTestbed();
    const plain = await newCart(bed);
    const abandoned = await newCart(bed);
    const stored = bed.carts.carts.get(abandoned.cartId);
    if (stored === undefined) throw new Error('no cart');
    bed.carts.carts.set(abandoned.cartId, { ...stored, email: 'ada@example.com' });

    bed.advance(31 * DAY_MS);
    expect(await bed.cleanup.batch()).toBe(1);
    expect(bed.carts.carts.has(plain.cartId)).toBe(false);
    expect(bed.carts.carts.get(abandoned.cartId)?.status).toBe('expired');
    expect(errorOf(await bed.useCases.get(abandoned))).toBe('not_found');
    bed.advance(60 * DAY_MS);
    expect(await bed.cleanup.batch()).toBe(1);
    expect(bed.carts.carts.size).toBe(0);
  });
});

describe('a cart after signing in (CRT-004)', () => {
  const ADA = '0193a9c4-1a2b-7c3d-8e4f-0000000a0001' as Uuid;
  const EVE = '0193a9c4-1a2b-7c3d-8e4f-0000000a0002' as Uuid;
  const keyOf = ({ view, token }: { view: CartView; token: string }): CartKey => ({
    cartId: view.cart.id,
    token,
  });

  it('merges the cart of this device with the one left on another', async () => {
    const bed = cartTestbed();
    const [shirt, hat, sock] = [bed.addVariant(1000), bed.addVariant(500), bed.addVariant(100)];
    const phone = await newCart(bed);
    await bed.useCases.addLine(phone, { variantId: shirt, quantity: 3, properties: [] });
    await bed.useCases.addLine(phone, { variantId: hat, quantity: 1, properties: [] });
    await bed.useCases.update(phone, { note: 'Ring twice' });
    await bed.useCases.claim(ADA, phone);
    const laptop = await newCart(bed);
    await bed.useCases.addLine(laptop, { variantId: sock, quantity: 2, properties: [] });
    await bed.useCases.addLine(laptop, { variantId: shirt, quantity: 1, properties: [] });

    const claimed = value(await bed.useCases.claim(ADA, laptop));

    expect(claimed.view.cart).toMatchObject({ id: laptop.cartId, note: 'Ring twice' });
    expect(claimed.view.lines.map(({ line }) => [line.variantId, line.quantity])).toEqual([
      [sock, 2],
      [shirt, 3],
      [hat, 1],
    ]);
    expect(claimed.view.totals.total.amount).toBe(3700);
    expect([...bed.carts.carts.keys()]).toEqual([laptop.cartId]);
    // Claiming again, as a repeated request would, changes nothing.
    const again = value(await bed.useCases.claim(ADA, keyOf(claimed)));
    expect(quantities(again.view)).toEqual([2, 3, 1]);
  });

  it('brings the cart back on a device without one, under a new token', async () => {
    const bed = cartTestbed();
    const phone = await newCart(bed);
    const first = value(await bed.useCases.claim(ADA, phone));

    const second = value(await bed.useCases.claim(ADA, null));

    expect(second.view.cart.id).toBe(phone.cartId);
    expect(errorOf(await bed.useCases.get(keyOf(first)))).toBe('not_found');
    expect(value(await bed.useCases.get(keyOf(second))).cart.id).toBe(phone.cartId);
    expect(errorOf(await bed.useCases.claim(EVE, null))).toBe('not_found');
  });

  it('takes no cart it cannot prove, nor another customer’s', async () => {
    const bed = cartTestbed();
    const cart = await newCart(bed);

    expect(errorOf(await bed.useCases.claim(EVE, { ...cart, token: 'wrong' }))).toBe('not_found');
    const adas = value(await bed.useCases.claim(ADA, cart));
    expect(errorOf(await bed.useCases.claim(EVE, keyOf(adas)))).toBe('not_found');
    expect(value(await bed.useCases.get(keyOf(adas))).cart.customerId).toBe(ADA);
  });

  it('leaves alone a cart that has expired', async () => {
    const bed = cartTestbed();
    await bed.useCases.claim(ADA, await newCart(bed));
    bed.advance(31 * DAY_MS);

    expect(errorOf(await bed.useCases.claim(ADA, null))).toBe('not_found');
  });

  it('drops what a full cart has no room for', () => {
    const line = (n: number) => ({
      id: `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid,
      variantId: `0193a9c4-1a2b-7c3d-8e4f-${(n + 5000).toString(16).padStart(12, '0')}` as Uuid,
      quantity: 1,
      properties: [],
      position: n,
      seenPriceAmount: 1,
      seenAvailable: true,
      productTitle: '',
      variantTitle: '',
      fixedPriceAmount: null,
      custom: null,
    });
    const kept = Array.from({ length: CART_LIMITS.lines - 1 }, (_, index) => line(index));

    const { added, raised } = mergeLines(kept, [line(200), line(201), { ...line(3), quantity: 5 }]);

    expect(added.map(({ id, position }) => [id, position])).toEqual([
      [line(200).id, CART_LIMITS.lines - 1],
    ]);
    expect(raised).toEqual([{ id: line(3).id, quantity: 5 }]);
  });
});

describe('a cart opened by the link of a recovery email (CHK-010)', () => {
  it('is the same cart, whose own token keeps working, and notes when its shopper came back', async () => {
    const bed = cartTestbed();
    const key = await newCart(bed);
    const link = { ...key, token: 'link' };
    expect(errorOf(await bed.useCases.get(link))).toBe('not_found');
    const cart = value(await bed.useCases.get(key)).cart;
    bed.carts.carts.set(key.cartId, { ...cart, recoveryTokenHash: 'hash:link' });

    await bed.useCases.get(key);
    expect(bed.carts.carts.get(key.cartId)?.recoveryOpenedAt).toBeNull();
    expect(value(await bed.useCases.get(link)).cart.id).toBe(key.cartId);
    const openedAt = bed.now();
    expect(bed.carts.carts.get(key.cartId)?.recoveryOpenedAt).toEqual(openedAt);

    bed.advance(DAY_MS);
    await bed.useCases.get(link);
    expect(bed.carts.carts.get(key.cartId)?.recoveryOpenedAt).toEqual(openedAt);
    expect(value(await bed.useCases.update(key, { note: 'Still mine' })).cart.note).toBe(
      'Still mine',
    );
  });
});

describe('a discount code (P4.5.4)', () => {
  async function cartOf(bed: ReturnType<typeof cartTestbed>, variantId: Uuid) {
    const lines = [{ variantId, quantity: 2, properties: [] }];
    const { view, token } = value(
      await bed.useCases.create({ currencyCode: 'EUR', lines, note: null, attributes: [] }),
    );
    return { cartId: view.cart.id, token };
  }

  it('comes off the totals until it is removed, in any case', async () => {
    const bed = cartTestbed();
    bed.discounts.set('TEN', { bps: 1_000, minimum: 0 });
    const key = await cartOf(bed, bed.addVariant(1_000));
    const applied = value(await bed.useCases.applyDiscountCode(key, 'ten'));
    expect(applied).toMatchObject({
      cart: { discountCodes: ['TEN'], version: 2 },
      discounts: [{ code: 'TEN', refusal: null, amount: { amount: 200 } }],
      totals: { discountTotal: { amount: 200 }, total: { amount: 1_800 } },
    });
    expect(value(await bed.useCases.get(key)).totals.total.amount).toBe(1_800);
    const kept = value(await bed.useCases.removeDiscountCode(key, 'other'));
    expect(kept.discounts).toHaveLength(1);
    expect(value(await bed.useCases.removeDiscountCode(key, 'Ten'))).toMatchObject({
      discounts: [],
      totals: { total: { amount: 2_000 } },
    });
  });

  it('takes the place of the one before, but only when it applies', async () => {
    const bed = cartTestbed();
    bed.discounts
      .set('TEN', { bps: 1_000, minimum: 0 })
      .set('HALF', { bps: 5_000, minimum: 5_000 });
    const key = await cartOf(bed, bed.addVariant(1_000));
    value(await bed.useCases.applyDiscountCode(key, 'TEN'));
    expect(await bed.useCases.applyDiscountCode(key, 'HALF')).toMatchObject({
      error: { code: 'discount_not_applicable', meta: { reason: 'minimum_subtotal' } },
    });
    expect(value(await bed.useCases.get(key)).cart).toMatchObject({
      discountCodes: ['TEN'],
      version: 2,
    });
    bed.discounts.set('HALF', { bps: 5_000, minimum: 0 });
    expect(value(await bed.useCases.applyDiscountCode(key, 'HALF')).cart.discountCodes).toEqual([
      'HALF',
    ]);
  });

  it('goes beside the automatic discounts it combines with, and never makes the cart dearer', async () => {
    const bed = cartTestbed();
    bed.automatic.push({ bps: 2_000, combines: false });
    bed.discounts.set('TEN', { bps: 1_000, minimum: 0 }).set('HALF', { bps: 5_000, minimum: 0 });
    const key = await cartOf(bed, bed.addVariant(1_000));
    const before = value(await bed.useCases.get(key));
    expect(before.discounts).toMatchObject([
      { code: null, title: 'Sale', amount: { amount: 400 } },
    ]);

    // 10% in the place of 20% would cost more.
    expect(await bed.useCases.applyDiscountCode(key, 'TEN')).toMatchObject({
      error: { code: 'discount_not_applicable', meta: { reason: 'better_discount' } },
    });
    expect(value(await bed.useCases.get(key)).cart.discountCodes).toEqual([]);
    const better = value(await bed.useCases.applyDiscountCode(key, 'HALF'));
    expect(better.discounts).toMatchObject([{ code: 'HALF', amount: { amount: 1_000 } }]);

    bed.automatic.splice(0, 1, { bps: 2_000, combines: true });
    const both = value(await bed.useCases.applyDiscountCode(key, 'TEN'));
    expect(both.totals.discountTotal.amount).toBe(200 + 360);
  });

  it('is checked on every read: it stops, says why, and applies again', async () => {
    const bed = cartTestbed();
    bed.discounts.set('TEN', { bps: 1_000, minimum: 2_000 });
    const variant = bed.addVariant(1_000);
    const key = await cartOf(bed, variant);
    const { lines } = value(await bed.useCases.applyDiscountCode(key, 'TEN'));
    const [first] = lines;
    if (first === undefined) throw new Error('no line');
    const lineId = first.line.id;
    const fewer = value(await bed.useCases.updateLine(key, lineId, { quantity: 1 }));
    expect(fewer).toMatchObject({
      discounts: [{ code: 'TEN', refusal: { reason: 'minimum_subtotal' }, amount: { amount: 0 } }],
      totals: { total: { amount: 1_000 } },
    });
    const more = value(await bed.useCases.updateLine(key, lineId, { quantity: 3 }));
    expect(more).toMatchObject({
      discounts: [{ refusal: null }],
      totals: { total: { amount: 2_700 } },
    });
    // What is no longer sold counts for nothing.
    bed.variants.delete(variant);
    expect(value(await bed.useCases.get(key)).discounts).toMatchObject([
      { refusal: { reason: 'minimum_subtotal' } },
    ]);
  });

  it('cannot change on a cart that is being paid for, nor without its token', async () => {
    const bed = cartTestbed();
    bed.discounts.set('TEN', { bps: 1_000, minimum: 0 });
    const key = await cartOf(bed, bed.addVariant(1_000));
    const stored = bed.carts.carts.get(key.cartId);
    if (stored === undefined) throw new Error('no cart');
    bed.carts.carts.set(key.cartId, { ...stored, status: 'locked' });
    const locked = { error: { code: 'cart_locked' } };
    expect(await bed.useCases.applyDiscountCode(key, 'TEN')).toMatchObject(locked);
    expect(await bed.useCases.removeDiscountCode(key, 'TEN')).toMatchObject(locked);
    const stranger = { ...key, token: 'x' };
    expect(await bed.useCases.applyDiscountCode(stranger, 'TEN')).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('follows the shopper to the merged cart, this device’s first (CRT-004)', async () => {
    const bed = cartTestbed();
    bed.discounts.set('TEN', { bps: 1_000, minimum: 0 }).set('HALF', { bps: 5_000, minimum: 0 });
    const customerId = 'c0000000-0000-7000-8000-000000000001' as Uuid;
    const variant = bed.addVariant(1_000);
    const elsewhere = await cartOf(bed, variant);
    value(await bed.useCases.applyDiscountCode(elsewhere, 'TEN'));
    value(await bed.useCases.claim(customerId, elsewhere));
    bed.advance(1_000);
    const plain = await cartOf(bed, variant);
    const merged = value(await bed.useCases.claim(customerId, plain));
    expect(merged.view.cart.discountCodes).toEqual(['TEN']);
    bed.advance(1_000);
    const own = await cartOf(bed, variant);
    value(await bed.useCases.applyDiscountCode(own, 'HALF'));
    expect(value(await bed.useCases.claim(customerId, own)).view.cart.discountCodes).toEqual([
      'HALF',
    ]);
  });
});

describe('the checkout’s part of a cart (CHK-001, CHK-003, CHK-005)', () => {
  const ADDRESS = {
    firstName: 'Ada',
    lastName: 'Lovelace',
    company: '',
    address1: ' Hauptstraße 1 ',
    address2: '',
    city: 'Berlin',
    regionCode: '',
    postalCode: '10115',
    countryCode: 'DE',
  };

  async function shipped() {
    const bed = cartTestbed();
    bed.rates.push(
      { code: 'free', amount: 0, minimum: 10_000 },
      { code: 'std', amount: 490, minimum: 0 },
    );
    bed.taxRates.push({ name: 'MwSt', rate: '0.19' });
    const variant = bed.addVariant(4_000, { available: 5, limited: true });
    const key = await newCart(bed);
    value(await bed.useCases.addLine(key, { variantId: variant, quantity: 1, properties: [] }));
    return { bed, key, variant };
  }

  it('is taxed and shipped once the address is known, and keeps the rate while it is offered', async () => {
    const { bed, key } = await shipped();
    expect(value(await bed.useCases.get(key)).shipping).toEqual({ kind: 'address_needed' });

    const addressed = value(
      await bed.useCases.update(key, { email: 'ada@example.test', shippingAddress: ADDRESS }),
    );
    expect(addressed.cart.shippingAddress?.address1).toBe('Hauptstraße 1');
    expect(addressed.totals.total.amount).toBe(4_760);
    expect(addressed.shipping).toMatchObject({ kind: 'rates', rates: [{ code: 'std' }] });
    expect(errorOf(await bed.useCases.selectShippingRate(key, 'free'))).toBe('validation_error');

    const chosen = value(await bed.useCases.selectShippingRate(key, 'std'));
    expect(chosen.shippingRate).toMatchObject({ code: 'std', amount: 490 });
    expect(chosen.totals.total.amount).toBe(5_250);
    // Another country, where it is not offered: nothing is charged for it.
    const moved = value(
      await bed.useCases.update(key, {
        shippingAddress: { ...ADDRESS, countryCode: 'AT', postalCode: '1010', city: 'Wien' },
      }),
    );
    expect(moved.shipping).toEqual({ kind: 'unavailable', reason: 'no_zone' });
    expect(moved.shippingRate).toBeNull();
    expect(moved.totals.total.amount).toBe(4_000);
  });

  it('is taxed where the shopper is billed, else at the store, when nothing ships', async () => {
    const bed = cartTestbed();
    bed.taxRates.push({ name: 'MwSt', rate: '0.19' });
    const file = bed.addVariant(1_000, undefined, { requiresShipping: false });
    const key = await newCart(bed);
    const before = value(
      await bed.useCases.addLine(key, { variantId: file, quantity: 1, properties: [] }),
    );
    expect(before).toMatchObject({ requiresShipping: false, shipping: { kind: 'not_required' } });
    expect(before.totals.taxTotal.amount).toBe(0);

    const known = value(await bed.useCases.update(key, { email: 'ada@example.test' }));
    expect(known.totals.taxTotal.amount).toBe(190);
    const abroad = value(
      await bed.useCases.update(key, {
        billingAddress: { ...ADDRESS, countryCode: 'AT', postalCode: '1010', city: 'Wien' },
      }),
    );
    expect(abroad.totals.taxTotal.amount).toBe(0);
  });

  it('says which part of which address is wrong, and changes nothing then', async () => {
    const { bed, key } = await shipped();
    const refused = await bed.useCases.update(key, {
      note: 'Hi',
      shippingAddress: { ...ADDRESS, postalCode: '1' },
      billingAddress: { ...ADDRESS, city: '' },
    });

    expect(!refused.ok && refused.error.issues.map(({ path }) => path)).toEqual([
      'shippingAddress.postalCode',
      'billingAddress.city',
    ]);
    expect(value(await bed.useCases.get(key)).cart.note).toBeNull();
  });

  it('starts a checkout once, with the first email', async () => {
    const { bed, key } = await shipped();
    await bed.useCases.update(key, { phone: '123' });
    expect(bed.events).toEqual([]);
    await bed.useCases.update(key, { email: 'ada@example.test' });
    await bed.useCases.update(key, { email: 'other@example.test' });

    expect(bed.events).toEqual([`checkout.started ${key.cartId}`]);
  });

  it('counts what it holds as its own while it is paid for', async () => {
    const { bed, key, variant } = await shipped();
    await bed.carts.lock(key.cartId, { paymentSessionId: UNKNOWN }, bed.now());
    bed.stock.set(variant, { available: 0, limited: true });
    expect(value(await bed.useCases.review(key)).lines[0]?.availability.available).toBe(false);

    bed.held.set(key.cartId, new Map([[variant, 1]]));

    expect(value(await bed.useCases.review(key)).lines[0]?.availability.available).toBe(true);
    expect(await bed.useCases.isLocked(key)).toBe(true);
    expect(await bed.useCases.isLocked({ ...key, token: 'wrong' })).toBe(false);
    expect(errorOf(await bed.useCases.review({ ...key, token: 'wrong' }))).toBe('not_found');
    expect(errorOf(await bed.useCases.selectShippingRate(key, 'std'))).toBe('cart_locked');
  });
});

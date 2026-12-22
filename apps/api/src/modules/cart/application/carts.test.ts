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
    });
    const kept = Array.from({ length: CART_LIMITS.lines - 1 }, (_, index) => line(index));

    const { added, raised } = mergeLines(kept, [line(200), line(201), { ...line(3), quantity: 5 }]);

    expect(added.map(({ id, position }) => [id, position])).toEqual([
      [line(200).id, CART_LIMITS.lines - 1],
    ]);
    expect(raised).toEqual([{ id: line(3).id, quantity: 5 }]);
  });
});

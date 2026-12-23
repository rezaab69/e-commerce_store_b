import type { Uuid } from '@sb/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { availableOf } from '../domain/stock.ts';
import { type InventoryTestbed, inventoryTestbed, STAFF } from '../test-support/testbed.ts';

const uuid = (n: number) => `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid;
const PRODUCT = uuid(0xaa);
const CART = uuid(0xc1);
const OTHER_CART = uuid(0xc2);
const SESSION = uuid(0x51);
const ORDER = uuid(0x01);
const EXPIRES = new Date('2026-12-09T10:30:00.000Z');

async function stocked(
  bed: InventoryTestbed,
  onHand: number,
  options: Parameters<InventoryTestbed['addVariant']>[1] = {},
): Promise<Uuid> {
  await bed.useCases.provisionDefaultLocation.execute();
  const variant = bed.addVariant(PRODUCT, options);
  await bed.useCases.variantsSaved.saved([variant]);
  if (onHand !== 0) {
    await bed.useCases.adjustInventory.execute({
      locationId: null,
      reason: 'received',
      changes: [{ variantId: variant, change: { kind: 'set', onHand } }],
      actor: STAFF,
    });
  }
  return variant;
}

function levelOf(bed: InventoryTestbed, variant: Uuid) {
  const level = [...bed.inventory.levels.values()].find(({ variantId }) => variantId === variant);
  if (level === undefined) throw new Error('No level');
  const { onHand, committed, reserved } = level;
  return { onHand, committed, reserved };
}

const hold = (
  bed: InventoryTestbed,
  lines: readonly { variantId: Uuid; quantity: number }[],
  cartId = CART,
) => bed.reservations.hold({ cartId, paymentSessionId: SESSION, expiresAt: EXPIRES }, lines);

describe('stock a payment holds (INV-004; commerce flows §6)', () => {
  it('holds what is available, and no more, until it is released', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 3);

    expect((await hold(bed, [{ variantId: variant, quantity: 2 }])).ok).toBe(true);
    expect(levelOf(bed, variant)).toEqual({ onHand: 3, committed: 0, reserved: 2 });
    expect(await bed.reservations.heldBy(CART)).toEqual(new Map([[variant, 2]]));

    const second = await hold(bed, [{ variantId: variant, quantity: 2 }], OTHER_CART);
    expect(second).toMatchObject({
      ok: false,
      error: { code: 'insufficient_stock', meta: { available: 1 } },
    });
    expect(levelOf(bed, variant)).toEqual({ onHand: 3, committed: 0, reserved: 2 });

    await bed.reservations.release(CART, 'expired');
    expect(levelOf(bed, variant)).toEqual({ onHand: 3, committed: 0, reserved: 0 });
    expect(bed.inventory.reservations.map(({ status }) => status)).toEqual(['expired']);
    // Nothing is left to release.
    await bed.reservations.release(CART, 'released');
    expect(levelOf(bed, variant).reserved).toBe(0);
  });

  it('holds all lines or none, counting a variant across its lines', async () => {
    const bed = inventoryTestbed();
    const [plenty, few] = [await stocked(bed, 9), await stocked(bed, 3)];

    const refused = await hold(bed, [
      { variantId: plenty, quantity: 1 },
      { variantId: few, quantity: 2 },
      { variantId: few, quantity: 2 },
    ]);

    expect(refused.ok).toBe(false);
    expect(levelOf(bed, plenty).reserved).toBe(0);
    expect(levelOf(bed, few).reserved).toBe(0);
    expect(bed.inventory.reservations).toEqual([]);
  });

  it('holds beyond the stock of a variant that keeps selling, and nothing of an untracked one', async () => {
    const bed = inventoryTestbed();
    const continues = await stocked(bed, 1, { policy: 'continue' });
    const untracked = await stocked(bed, 0, { tracked: false });

    const held = await hold(bed, [
      { variantId: continues, quantity: 5 },
      { variantId: untracked, quantity: 5 },
    ]);

    expect(held.ok).toBe(true);
    expect(availableOf(levelOf(bed, continues))).toBe(-4);
    expect(levelOf(bed, untracked).reserved).toBe(0);
  });

  it('refuses a variant that is gone', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 3);
    bed.variants.delete(variant);

    expect(await hold(bed, [{ variantId: variant, quantity: 1 }])).toMatchObject({
      ok: false,
      error: { code: 'insufficient_stock', meta: { available: 0 } },
    });
  });
});

describe('stock an order takes', () => {
  it('turns what the cart holds into a commitment, with a sale in the ledger', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 3);
    await hold(bed, [{ variantId: variant, quantity: 2 }]);

    const committed = await bed.reservations.commit(
      { cartId: CART, orderId: ORDER, whenShort: 'oversell' },
      [{ variantId: variant, quantity: 2 }],
    );

    expect(committed).toEqual({ ok: true, value: { oversold: [] } });
    expect(levelOf(bed, variant)).toEqual({ onHand: 3, committed: 2, reserved: 0 });
    expect(bed.inventory.reservations.map(({ status }) => status)).toEqual(['committed']);
    expect(bed.inventory.movements.at(-1)).toMatchObject({
      kind: 'sale',
      onHandDelta: 0,
      committedDelta: 2,
      referenceType: 'order',
      referenceId: ORDER,
    });
  });

  it('takes stock directly for a manual method, and refuses when there is too little', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 1);
    const commit = (cartId: Uuid) =>
      bed.reservations.commit({ cartId, orderId: ORDER, whenShort: 'refuse' }, [
        { variantId: variant, quantity: 1 },
      ]);

    expect((await commit(CART)).ok).toBe(true);
    expect(await commit(OTHER_CART)).toMatchObject({
      ok: false,
      error: { code: 'insufficient_stock' },
    });
    expect(levelOf(bed, variant)).toEqual({ onHand: 1, committed: 1, reserved: 0 });
  });

  it('takes stock again for a payment whose hold ended, and says what was sold twice', async () => {
    const bed = inventoryTestbed();
    const [free, gone] = [await stocked(bed, 5), await stocked(bed, 1)];
    const lines = [
      { variantId: free, quantity: 1 },
      { variantId: gone, quantity: 1 },
    ];
    await hold(bed, lines);
    await bed.reservations.release(CART, 'expired');
    await hold(bed, [{ variantId: gone, quantity: 1 }], OTHER_CART);

    const committed = await bed.reservations.commit(
      { cartId: CART, orderId: ORDER, whenShort: 'oversell' },
      lines,
    );

    expect(committed).toEqual({ ok: true, value: { oversold: [gone] } });
    expect(levelOf(bed, free).committed).toBe(1);
    expect(levelOf(bed, gone)).toEqual({ onHand: 1, committed: 1, reserved: 1 });
  });

  it('never holds or commits more than there is, whatever carts do in whatever order', async () => {
    const step = fc.record({
      cart: fc.integer({ min: 1, max: 4 }),
      quantity: fc.integer({ min: 1, max: 4 }),
      act: fc.constantFrom('hold', 'release', 'commit'),
    });
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 8 }), fc.array(step), async (onHand, steps) => {
        const bed = inventoryTestbed();
        const variant = await stocked(bed, onHand);
        for (const [index, { cart, quantity, act }] of steps.entries()) {
          const cartId = uuid(0xc0 + cart);
          const lines = [{ variantId: variant, quantity }];
          if (act === 'release') await bed.reservations.release(cartId, 'released');
          else if (act === 'hold') {
            await bed.reservations.release(cartId, 'released');
            await hold(bed, lines, cartId);
          } else {
            await bed.reservations.commit(
              { cartId, orderId: uuid(0x100 + index), whenShort: 'refuse' },
              lines,
            );
          }
          const level = levelOf(bed, variant);
          expect(level.reserved).toBeGreaterThanOrEqual(0);
          expect(availableOf(level)).toBeGreaterThanOrEqual(0);
          const active = bed.inventory.reservations.filter(({ status }) => status === 'active');
          expect(active.reduce((sum, row) => sum + row.quantity, 0)).toBe(level.reserved);
          const sold = bed.inventory.movements.reduce((sum, row) => sum + row.committedDelta, 0);
          expect(sold).toBe(level.committed);
        }
      }),
      { numRuns: 60 },
    );
  });
});

describe('stock of a cancelled order (P4.8.4; commerce flows §6.2)', () => {
  const line = (variantId: Uuid, quantity: number) => ({ variantId, quantity });
  const sell = (bed: InventoryTestbed, lines: Parameters<typeof hold>[1], orderId = ORDER) =>
    bed.reservations.commit({ cartId: CART, orderId, whenShort: 'oversell' }, lines);

  it('can be sold again, once, whoever else has some committed', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 5);
    await sell(bed, [line(variant, 2), line(variant, 1)]);
    await sell(bed, [line(variant, 1)], uuid(0x02));

    await bed.reservations.releaseOrder(ORDER, { restock: true, actor: STAFF });
    expect(levelOf(bed, variant)).toEqual({ onHand: 5, committed: 1, reserved: 0 });
    expect(bed.inventory.movements.at(-1)).toMatchObject({
      kind: 'cancel',
      onHandDelta: 0,
      committedDelta: -3,
      referenceId: ORDER,
      actor: STAFF,
    });

    const written = bed.inventory.movements.length;
    await bed.reservations.releaseOrder(ORDER, { restock: true, actor: STAFF });
    expect(levelOf(bed, variant).committed).toBe(1);
    expect(bed.inventory.movements).toHaveLength(written);
  });

  it('leaves the stock with the order when it is not to be sold again', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 5);
    await sell(bed, [line(variant, 2)]);

    await bed.reservations.releaseOrder(ORDER, { restock: false, actor: STAFF });

    expect(levelOf(bed, variant)).toEqual({ onHand: 3, committed: 0, reserved: 0 });
  });

  it('is nothing for goods that were not tracked', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 0, { tracked: false });
    await sell(bed, [line(variant, 2)]);

    await bed.reservations.releaseOrder(ORDER, { restock: false, actor: STAFF });

    expect(levelOf(bed, variant)).toEqual({ onHand: 0, committed: 0, reserved: 0 });
  });

  it('keeps the ledger equal to the levels after any sales and cancellations', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            order: fc.integer({ min: 1, max: 4 }),
            quantity: fc.integer({ min: 1, max: 5 }),
            cancel: fc.boolean(),
            restock: fc.boolean(),
          }),
          { maxLength: 12 },
        ),
        async (steps) => {
          const bed = inventoryTestbed();
          const variant = await stocked(bed, 10);
          for (const { order, quantity, cancel, restock } of steps) {
            const id = uuid(order);
            if (cancel) await bed.reservations.releaseOrder(id, { restock, actor: STAFF });
            else await sell(bed, [line(variant, quantity)], id);
          }
          const sum = (pick: 'onHandDelta' | 'committedDelta') =>
            bed.inventory.movements.reduce((total, movement) => total + movement[pick], 0);
          expect(levelOf(bed, variant)).toEqual({
            onHand: sum('onHandDelta'),
            committed: sum('committedDelta'),
            reserved: 0,
          });
          expect(levelOf(bed, variant).committed).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 50 },
    );
  });
});

describe('stock of what is sent and what comes back (P4.9.2; commerce flows §6.2)', () => {
  const line = (variantId: Uuid, quantity: number) => ({ variantId, quantity });
  const sell = (bed: InventoryTestbed, lines: Parameters<typeof hold>[1], orderId = ORDER) =>
    bed.reservations.commit({ cartId: CART, orderId, whenShort: 'oversell' }, lines);

  it('leaves the stock as it is sent, and no more than the order had', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 5);
    await sell(bed, [line(variant, 3)]);

    await bed.reservations.fulfill(ORDER, [line(variant, 1)], STAFF);
    expect(levelOf(bed, variant)).toEqual({ onHand: 4, committed: 2, reserved: 0 });
    expect(bed.inventory.movements.at(-1)).toMatchObject({
      kind: 'fulfillment',
      onHandDelta: -1,
      committedDelta: -1,
      referenceId: ORDER,
      actor: STAFF,
    });

    await bed.reservations.fulfill(ORDER, [line(variant, 2), line(variant, 2)], STAFF);
    expect(levelOf(bed, variant)).toEqual({ onHand: 2, committed: 0, reserved: 0 });
  });

  it('gives up single units before they are sent, and cancels only the rest', async () => {
    const bed = inventoryTestbed();
    const variant = await stocked(bed, 5);
    await sell(bed, [line(variant, 4)]);

    await bed.reservations.releaseUnits(ORDER, [line(variant, 1)], { restock: true, actor: STAFF });
    expect(levelOf(bed, variant)).toEqual({ onHand: 5, committed: 3, reserved: 0 });
    await bed.reservations.releaseUnits(ORDER, [line(variant, 1)], {
      restock: false,
      actor: STAFF,
    });
    expect(levelOf(bed, variant)).toEqual({ onHand: 4, committed: 2, reserved: 0 });
    await bed.reservations.fulfill(ORDER, [line(variant, 1)], STAFF);
    await bed.reservations.releaseOrder(ORDER, { restock: true, actor: STAFF });
    expect(levelOf(bed, variant)).toEqual({ onHand: 3, committed: 0, reserved: 0 });
  });

  it('comes back on the shelf, unless nobody counts it', async () => {
    const bed = inventoryTestbed();
    const counted = await stocked(bed, 5);
    const uncounted = await stocked(bed, 0, { tracked: false });
    await sell(bed, [line(counted, 2), line(uncounted, 2)]);
    await bed.reservations.fulfill(ORDER, [line(counted, 2), line(uncounted, 2)], STAFF);

    await bed.reservations.restock(ORDER, [line(counted, 1), line(uncounted, 1)], STAFF);

    expect(levelOf(bed, counted)).toEqual({ onHand: 4, committed: 0, reserved: 0 });
    expect(levelOf(bed, uncounted)).toMatchObject({ onHand: 0 });
    expect(bed.inventory.movements.at(-1)).toMatchObject({
      kind: 'restock',
      onHandDelta: 1,
      committedDelta: 0,
    });
  });

  it('keeps the ledger equal to the levels, whatever happens to orders in any order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.record({
            order: fc.integer({ min: 1, max: 3 }),
            quantity: fc.integer({ min: 1, max: 4 }),
            step: fc.constantFrom('sell', 'fulfill', 'release', 'restock', 'cancel'),
            restock: fc.boolean(),
          }),
          { maxLength: 15 },
        ),
        async (steps) => {
          const bed = inventoryTestbed();
          const variant = await stocked(bed, 10);
          for (const { order, quantity, step, restock } of steps) {
            const id = uuid(order);
            const lines = [line(variant, quantity)];
            const how = { restock, actor: STAFF };
            if (step === 'sell') await sell(bed, lines, id);
            if (step === 'fulfill') await bed.reservations.fulfill(id, lines, STAFF);
            if (step === 'release') await bed.reservations.releaseUnits(id, lines, how);
            if (step === 'restock') await bed.reservations.restock(id, lines, STAFF);
            if (step === 'cancel') await bed.reservations.releaseOrder(id, how);
          }
          const sum = (pick: 'onHandDelta' | 'committedDelta') =>
            bed.inventory.movements.reduce((total, movement) => total + movement[pick], 0);
          const level = levelOf(bed, variant);
          expect(level).toEqual({
            onHand: sum('onHandDelta'),
            committed: sum('committedDelta'),
            reserved: 0,
          });
          expect(level.committed).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 50 },
    );
  });
});

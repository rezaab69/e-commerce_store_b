import { type AppError, encodeTypeId, ID_PREFIXES, type Result, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { QUANTITY_MAX } from '../domain/stock.ts';
import { inventoryTestbed, STAFF } from '../test-support/testbed.ts';
import { DEFAULT_LOCATION_NAME } from './inventory.ts';

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

function errorOf<T>(result: Result<T, AppError>): AppError {
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

const PRODUCT = '0193a9c4-1a2b-7c3d-8e4f-0000000000aa' as Uuid;

/** A store with its default location and `count` tracked variants of one product, stocked. */
async function stocked(count = 1, onHand = 10, policy: 'deny' | 'continue' = 'deny') {
  const bed = inventoryTestbed();
  await bed.useCases.provisionDefaultLocation.execute();
  const variants = Array.from({ length: count }, () => bed.addVariant(PRODUCT, { policy }));
  await bed.useCases.variantsSaved.saved(variants);
  if (onHand !== 0) {
    valueOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'received',
        changes: variants.map((variantId) => ({ variantId, change: { kind: 'set', onHand } })),
        actor: STAFF,
      }),
    );
  }
  const location = await bed.inventory.defaultLocation();
  if (location === null) throw new Error('no default location');
  return { bed, variants, location };
}

describe('the default location (P2.3.1)', () => {
  it('is created once by provisioning', async () => {
    const bed = inventoryTestbed();

    await bed.useCases.provisionDefaultLocation.execute();
    await bed.useCases.provisionDefaultLocation.execute();

    expect([...bed.inventory.locations.values()]).toEqual([
      expect.objectContaining({ name: DEFAULT_LOCATION_NAME, isDefault: true, isActive: true }),
    ]);
  });
});

describe('levels of saved variants', () => {
  it('start at zero at the default location, once, even before provisioning finished', async () => {
    const bed = inventoryTestbed();
    const variant = bed.addVariant(PRODUCT);

    await bed.useCases.variantsSaved.saved([variant]);
    await bed.useCases.variantsSaved.saved([variant]);

    expect([...bed.inventory.levels.values()]).toEqual([
      expect.objectContaining({ variantId: variant, onHand: 0, committed: 0, reserved: 0 }),
    ]);
    expect(bed.inventory.locations.size).toBe(1);
    expect(bed.inventory.movements).toEqual([]);
  });
});

describe('adjusting stock (P2.3.2, INV-003)', () => {
  it('adds a delta, records who, when, why and how much, and announces the level', async () => {
    const { bed, variants, location } = await stocked();
    const [variant] = variants as [Uuid];
    bed.clock.advance(60_000);

    const [level] = valueOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'damaged',
        changes: [{ variantId: variant, change: { kind: 'delta', delta: -3 } }],
        actor: STAFF,
      }),
    );

    expect(level).toMatchObject({
      variantId: variant,
      locationId: location.id,
      onHand: 7,
      available: 7,
      tracked: true,
      policy: 'deny',
      availableForSale: true,
    });
    expect(bed.inventory.movements.at(-1)).toMatchObject({
      variantId: variant,
      locationId: location.id,
      kind: 'adjustment',
      onHandDelta: -3,
      committedDelta: 0,
      reason: 'damaged',
      referenceType: null,
      actor: STAFF,
      createdAt: bed.clock.now(),
    });
    expect(bed.events.at(-1)).toEqual({ variantId: variant, onHand: 7, actor: STAFF });
    expect(bed.locked.at(-1)).toBe(true);
  });

  it('records the difference of a count, and nothing for a count that matches', async () => {
    const { bed, variants } = await stocked(2, 5);
    const [first, second] = variants as [Uuid, Uuid];
    const movements = bed.inventory.movements.length;
    const events = bed.events.length;

    const levels = valueOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'correction',
        changes: [
          { variantId: first, change: { kind: 'set', onHand: 9 } },
          { variantId: second, change: { kind: 'set', onHand: 5 } },
        ],
        actor: STAFF,
      }),
    );

    expect(levels.map(({ onHand }) => onHand)).toEqual([9, 5]);
    expect(bed.inventory.movements.slice(movements).map(({ onHandDelta }) => onHandDelta)).toEqual([
      4,
    ]);
    expect(bed.events).toHaveLength(events + 1);
  });

  it('changes all variants or none: one short variant refuses the whole request', async () => {
    const { bed, variants } = await stocked(2, 2);
    const [first, second] = variants as [Uuid, Uuid];
    const movements = bed.inventory.movements.length;

    const error = errorOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'theft_or_loss',
        changes: [
          { variantId: first, change: { kind: 'delta', delta: -1 } },
          { variantId: second, change: { kind: 'delta', delta: -3 } },
        ],
        actor: STAFF,
      }),
    );

    expect(error).toMatchObject({
      code: 'insufficient_stock',
      meta: { variantId: encodeTypeId(ID_PREFIXES.variant, second), available: 2 },
    });
    expect([...bed.inventory.levels.values()].map(({ onHand }) => onHand)).toEqual([2, 2]);
    expect(bed.inventory.movements).toHaveLength(movements);
  });

  it('lets a variant that keeps selling go below zero', async () => {
    const { bed, variants } = await stocked(1, 1, 'continue');
    const [variant] = variants as [Uuid];

    const [level] = valueOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'correction',
        changes: [{ variantId: variant, change: { kind: 'delta', delta: -4 } }],
        actor: STAFF,
      }),
    );

    expect(level).toMatchObject({ onHand: -3, available: -3, availableForSale: true });
  });

  it('names every field it cannot use, at once, and changes nothing', async () => {
    const { bed, variants, location } = await stocked(1, 3);
    const [tracked] = variants as [Uuid];
    const untracked = bed.addVariant(PRODUCT, { tracked: false });
    const removed = bed.addVariant(PRODUCT);
    const variant = bed.variants.get(removed);
    if (variant !== undefined) variant.removed = true;

    const error = errorOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'correction',
        changes: [
          { variantId: tracked, change: { kind: 'delta', delta: 1 } },
          { variantId: untracked, change: { kind: 'delta', delta: 1 } },
          { variantId: removed, change: { kind: 'delta', delta: 1 } },
          { variantId: tracked, change: { kind: 'delta', delta: 1 } },
        ],
        actor: STAFF,
      }),
    );

    expect(error.code).toBe('validation_error');
    expect(error.issues.map(({ path, code }) => [path, code])).toEqual([
      ['changes[1].variantId', 'not_tracked'],
      ['changes[2].variantId', 'not_found'],
      ['changes[3].variantId', 'duplicate'],
    ]);
    expect(bed.inventory.level(tracked, location.id)?.onHand).toBe(3);
  });

  it('refuses an unknown location and a quantity beyond the bound', async () => {
    const { bed, variants } = await stocked(1, 3);
    const [variant] = variants as [Uuid];

    const location = errorOf(
      await bed.useCases.adjustInventory.execute({
        locationId: bed.newId(),
        reason: 'correction',
        changes: [{ variantId: variant, change: { kind: 'delta', delta: 1 } }],
        actor: STAFF,
      }),
    );
    const bound = errorOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'received',
        changes: [{ variantId: variant, change: { kind: 'delta', delta: QUANTITY_MAX } }],
        actor: STAFF,
      }),
    );

    expect(location.issues).toEqual([
      expect.objectContaining({ path: 'locationId', code: 'not_found' }),
    ]);
    expect(bound.issues).toEqual([
      expect.objectContaining({ path: 'changes[0]', code: 'too_big' }),
    ]);
  });
});

describe('listing levels (P2.3.3, P2.3.4)', () => {
  it('lists a product’s live variants with what is available, in variant order', async () => {
    const { bed, variants } = await stocked(3, 4);
    const [first, second, third] = [...variants].sort() as [Uuid, Uuid, Uuid];
    const gone = bed.variants.get(second);
    if (gone !== undefined) gone.removed = true;
    const other = bed.addVariant('0193a9c4-1a2b-7c3d-8e4f-0000000000bb' as Uuid);
    await bed.useCases.variantsSaved.saved([other]);

    const page = valueOf(
      await bed.useCases.listLevels.execute({
        locationId: null,
        productId: PRODUCT,
        variantId: null,
        after: null,
        limit: 10,
      }),
    );

    expect(page.levels.map(({ variantId, available }) => [variantId, available])).toEqual([
      [first, 4],
      [third, 4],
    ]);
    expect(page.hasMore).toBe(false);
  });

  it('names each level’s product and variant, as the inventory table shows them (P2.6.4)', async () => {
    const { bed, variants } = await stocked(1, 2);
    const [variant] = [...variants] as [Uuid];
    const stored = bed.variants.get(variant);
    if (stored === undefined) throw new Error('no variant');
    bed.variants.set(variant, { ...stored, productTitle: 'Lamp', title: 'Large', sku: 'L-1' });

    const page = valueOf(
      await bed.useCases.listLevels.execute({
        locationId: null,
        productId: PRODUCT,
        variantId: null,
        after: null,
        limit: 10,
      }),
    );

    expect(page.levels.map(({ label }) => label)).toEqual([
      { productId: PRODUCT, productTitle: 'Lamp', title: 'Large', sku: 'L-1' },
    ]);
  });

  it('pages by the last level read, even when the page lost a removed variant', async () => {
    const { bed, variants } = await stocked(3, 1);
    const sorted = [...variants].sort() as [Uuid, Uuid, Uuid];
    const gone = bed.variants.get(sorted[1]);
    if (gone !== undefined) gone.removed = true;
    const query = { locationId: null, productId: null, variantId: null, limit: 2 };

    const first = valueOf(await bed.useCases.listLevels.execute({ ...query, after: null }));
    const second = valueOf(await bed.useCases.listLevels.execute({ ...query, after: first.last }));

    expect(first).toMatchObject({ hasMore: true, last: sorted[1] });
    expect(first.levels.map(({ variantId }) => variantId)).toEqual([sorted[0]]);
    expect(second.levels.map(({ variantId }) => variantId)).toEqual([sorted[2]]);
    expect(second.hasMore).toBe(false);
  });

  it('answers not found for a location the store does not have', async () => {
    const { bed } = await stocked();

    const error = errorOf(
      await bed.useCases.listLevels.execute({
        locationId: bed.newId(),
        productId: null,
        variantId: null,
        after: null,
        limit: 10,
      }),
    );

    expect(error.code).toBe('not_found');
  });
});

describe('the history (INV-003)', () => {
  it('lists changes newest first, those of a product’s removed variants included', async () => {
    const { bed, variants } = await stocked(2, 5);
    const [first, second] = variants as [Uuid, Uuid];
    bed.clock.advance(1_000);
    valueOf(
      await bed.useCases.adjustInventory.execute({
        locationId: null,
        reason: 'damaged',
        changes: [{ variantId: second, change: { kind: 'delta', delta: -1 } }],
        actor: STAFF,
      }),
    );
    const gone = bed.variants.get(second);
    if (gone !== undefined) gone.removed = true;

    const history = valueOf(
      await bed.useCases.listMovements.execute({
        locationId: null,
        productId: PRODUCT,
        variantId: null,
        after: null,
        limit: 10,
      }),
    );

    expect(
      history.map(({ variantId, onHandDelta, reason }) => [variantId, onHandDelta, reason]),
    ).toEqual([
      [second, -1, 'damaged'],
      ...[first, second]
        .map((id) => [id, 5, 'received'] as const)
        .sort((a, b) => (a[0] < b[0] ? 1 : -1)),
    ]);
  });

  it('is empty for a product that does not exist', async () => {
    const { bed } = await stocked();

    expect(
      valueOf(
        await bed.useCases.listMovements.execute({
          locationId: null,
          productId: bed.newId(),
          variantId: null,
          after: null,
          limit: 10,
        }),
      ),
    ).toEqual([]);
  });
});

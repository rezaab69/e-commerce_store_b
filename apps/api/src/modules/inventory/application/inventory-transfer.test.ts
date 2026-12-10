import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { inventoryTestbed } from '../test-support/testbed.ts';
import { InventoryTransfer } from './inventory-transfer.ts';

const PRODUCT = '0193a9c4-1a2b-7c3d-8e4f-0000000000aa' as Uuid;
const USER = '0193a9c4-1a2b-7c3d-8e4f-000000000002' as Uuid;

async function world() {
  const bed = inventoryTestbed();
  await bed.useCases.provisionDefaultLocation.execute();
  const mug = bed.addVariant(PRODUCT, { sku: 'MUG' });
  const gift = bed.addVariant(PRODUCT, { sku: 'GIFT', tracked: false });
  await bed.useCases.variantsSaved.saved([mug, gift]);
  const location = await bed.inventory.defaultLocation();
  if (location === null) throw new Error('no default location');
  const transfer = new InventoryTransfer(bed.deps, bed.useCases);
  return { bed, mug, gift, location, transfer };
}

describe('inventory for imports and exports (P2.7.4)', () => {
  it('lists the locations and finds variants by SKU', async () => {
    const { transfer, mug, gift, location } = await world();
    expect((await transfer.locations()).map(({ id }) => id)).toEqual([location.id]);
    expect(await transfer.variantsBySku(['MUG', 'NONE'])).toEqual(
      new Map([
        ['MUG', [mug]],
        ['NONE', []],
      ]),
    );
    expect(await transfer.liveVariants([mug, gift, PRODUCT])).toEqual(new Set([mug, gift]));
  });

  it('sets on hand as a correction by the user, and says when nothing changed', async () => {
    const { bed, transfer, mug, location } = await world();
    expect(await transfer.setOnHand(location.id, mug, 6, USER)).toEqual({
      ok: true,
      value: 'changed',
    });
    expect(await transfer.setOnHand(location.id, mug, 6, USER)).toEqual({
      ok: true,
      value: 'unchanged',
    });
    expect(bed.events.at(-1)).toMatchObject({ onHand: 6, actor: { type: 'user', id: USER } });
    expect(bed.inventory.movements.at(-1)).toMatchObject({ reason: 'correction', onHandDelta: 6 });
  });

  it('refuses an untracked variant, saying why', async () => {
    const { transfer, gift, location } = await world();
    expect(await transfer.setOnHand(location.id, gift, 1, null)).toEqual({
      ok: false,
      error: 'Inventory is not tracked for this variant.',
    });
  });

  it('pages through the levels of a location with their names', async () => {
    const { transfer, mug, location } = await world();
    await transfer.setOnHand(location.id, mug, 3, USER);
    const page = await transfer.levels(location.id, null, 1);
    expect(page.levels).toHaveLength(1);
    expect(page.last).not.toBeNull();
    const rest = await transfer.levels(location.id, page.last, 10);
    expect(rest.last).toBeNull();
    const all = [...page.levels, ...rest.levels];
    expect(all.find(({ variantId }) => variantId === mug)).toMatchObject({
      onHand: 3,
      committed: 0,
      available: 3,
      productTitle: 'Product',
    });
  });
});

import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { inventoryTestbed, STAFF } from '../test-support/testbed.ts';
import { InventoryAvailability } from './availability.ts';

const PRODUCT = '0193a9c4-1a2b-7c3d-8e4f-0000000000aa' as Uuid;

describe('what shoppers can buy, for other modules (P2-WP5)', () => {
  it('sells untracked variants, those that keep selling, and those in stock', async () => {
    const bed = inventoryTestbed();
    await bed.useCases.provisionDefaultLocation.execute();
    const [stocked, empty, untracked, continues] = [
      bed.addVariant(PRODUCT),
      bed.addVariant(PRODUCT),
      bed.addVariant(PRODUCT, { tracked: false }),
      bed.addVariant(PRODUCT, { policy: 'continue' }),
    ];
    await bed.useCases.variantsSaved.saved([stocked, empty, untracked, continues]);
    const adjusted = await bed.useCases.adjustInventory.execute({
      locationId: null,
      reason: 'received',
      changes: [{ variantId: stocked, change: { kind: 'set', onHand: 2 } }],
      actor: STAFF,
    });
    expect(adjusted.ok).toBe(true);
    const variants = {
      settings: (ids: readonly Uuid[]) =>
        Promise.resolve(
          new Map(
            ids.flatMap((id) => {
              const variant = bed.variants.get(id);
              return variant === undefined ? [] : [[id, variant] as const];
            }),
          ),
        ),
    };
    const availability = new InventoryAvailability(variants, () => bed.inventory);

    expect(await availability.forSale([stocked, empty, untracked, continues, PRODUCT])).toEqual(
      new Map([
        [stocked, true],
        [empty, false],
        [untracked, true],
        [continues, true],
      ]),
    );
    expect(await availability.forSale([])).toEqual(new Map());
    // The cart's limit (P4-WP2): what is available, and no limit when it does not count.
    expect(await availability.stockOf([stocked, empty, untracked, continues, PRODUCT])).toEqual(
      new Map([
        [stocked, { available: 2, limited: true }],
        [empty, { available: 0, limited: true }],
        [untracked, { available: 0, limited: false }],
        [continues, { available: 0, limited: false }],
      ]),
    );
  });
});

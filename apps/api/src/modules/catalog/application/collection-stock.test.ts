import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { CollectionStockRegistry } from './collection-stock.ts';

const VARIANT = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;

describe('the stock of collection rules', () => {
  it('comes from the one module that provides it', async () => {
    const registry = new CollectionStockRegistry();
    const source = { availableOf: () => Promise.resolve(new Map([[VARIANT, 3]])) };

    expect(() => registry.availableOf([VARIANT])).toThrow(/No module provides stock/u);
    registry.provide(source);

    expect(await registry.availableOf([VARIANT])).toEqual(new Map([[VARIANT, 3]]));
    expect(() => {
      registry.provide(source);
    }).toThrow(/Two modules/u);
  });
});

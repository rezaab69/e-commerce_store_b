import type { Uuid } from '@sb/core';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { StockedVariantsRegistry } from './stocked-variants.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;

describe('the stock of variants, for the product list (CAT-006)', () => {
  it('comes from the one module that provides it', () => {
    const registry = new StockedVariantsRegistry();
    expect(() => registry.subquery(STORE)).toThrow(/No module provides/u);
    const subquery = sql`select 1`;
    const asked: Uuid[] = [];
    registry.provide((storeId) => {
      asked.push(storeId);
      return subquery;
    });
    expect(registry.subquery(STORE)).toBe(subquery);
    expect(asked).toEqual([STORE]);
    expect(() => {
      registry.provide(() => subquery);
    }).toThrow(/Two modules/u);
  });
});

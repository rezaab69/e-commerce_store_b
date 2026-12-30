import { describe, expect, it } from 'vitest';

import { CreateBulkJobRequest, ProductEditChanges } from './bulk.ts';

const refusedAt = (input: unknown) =>
  ProductEditChanges.safeParse(input).error?.issues.map(({ path }) => path.join('.'));

describe('an edit of many products (P8.7.5)', () => {
  it('changes at least one thing', () => {
    expect(ProductEditChanges.parse({ vendor: null })).toEqual({ vendor: null });
    expect(refusedAt({})).toEqual(['']);
    expect(refusedAt({ status: undefined })).toEqual(['']);
    // Something nobody knows is refused, not left out without a word.
    expect(ProductEditChanges.safeParse({ status: 'active', title: 'Lamp' }).success).toBe(false);
  });

  it('keeps the previous price to compare with only when the price changes', () => {
    const price = { kind: 'by_percentage', percentageBps: -1_500 };
    expect(ProductEditChanges.safeParse({ price, compareAtPrice: 'previous_price' }).success).toBe(
      true,
    );
    expect(refusedAt({ compareAtPrice: 'previous_price' })).toEqual(['compareAtPrice']);
    expect(ProductEditChanges.safeParse({ compareAtPrice: 'clear' }).success).toBe(true);
  });

  it('never takes more than the whole price off', () => {
    const off = (percentageBps: number) =>
      ProductEditChanges.safeParse({ price: { kind: 'by_percentage', percentageBps } }).success;
    expect([-10_000, -10_001, 90_000, 90_001].map(off)).toEqual([true, false, true, false]);
  });
});

describe('the columns of an import', () => {
  it('are no more than a file may have', () => {
    const importOf = (columns: number) =>
      CreateBulkJobRequest.safeParse({
        kind: 'product_import',
        file: { filename: 'products.csv', byteSize: 10 },
        columns: Object.fromEntries(
          Array.from({ length: columns }, (_, index) => [`Column ${String(index)}`, null]),
        ),
      }).success;
    expect(importOf(256)).toBe(true);
    expect(importOf(257)).toBe(false);
  });
});

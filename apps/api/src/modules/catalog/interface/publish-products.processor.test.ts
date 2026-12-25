import { describe, expect, it } from 'vitest';

import { countedUnits, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import { PUBLISH_BATCH } from '../application/products.ts';
import { PublishProductsProcessor } from './publish-products.processor.ts';

describe('publishing drafts whose time has come (CAT-012)', () => {
  it('goes on until a batch is not full, each in a unit of its own', async () => {
    const batches = [PUBLISH_BATCH, 2];
    const { state, units } = countedUnits();
    const publishDueProducts = { execute: () => Promise.resolve(batches.shift() ?? 0) };
    const processor = new PublishProductsProcessor({ publishDueProducts } as never, units);

    expect(await processor.process({ storeId: STORE, data: {} }, jobContext())).toEqual({
      published: PUBLISH_BATCH + 2,
    });
    expect(state.units).toBe(2);
  });
});

import { describe, expect, it } from 'vitest';

import { countedUnits, jobContext, STORE } from '../../../test-support/store-jobs.ts';
import type { TimePosition } from '../application/ports.ts';
import { RequestReviewsProcessor } from './review-requests.processor.ts';

describe('asking for reviews (CAT-011)', () => {
  it('goes on from where a batch ended, each in a unit of its own', async () => {
    const next: TimePosition = { at: new Date('2026-12-01T00:00:00.000Z'), id: STORE };
    const from: (TimePosition | null)[] = [];
    const { state, units } = countedUnits();
    const processor = new RequestReviewsProcessor(
      {
        request: (after) => {
          from.push(after);
          return Promise.resolve(
            after === null ? { requested: 5, next } : { requested: 1, next: null },
          );
        },
      },
      units,
    );

    expect(await processor.process({ storeId: STORE, data: {} }, jobContext())).toEqual({
      requested: 6,
    });
    expect([from, state.units]).toEqual([[null, next], 2]);
  });
});

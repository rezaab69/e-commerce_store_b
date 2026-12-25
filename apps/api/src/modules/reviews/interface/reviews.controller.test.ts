// The review routes over memory: what they answer, against the contracts. The same routes over HTTP
// and PostgreSQL are in catalog-enrichment.int.test.ts.
import { listReviews, writeReview } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countedUnits, STORE } from '../../../test-support/store-jobs.ts';
import { reviewEvents } from '../infrastructure/review-events.ts';
import { reviewsTestbed } from '../test-support/testbed.ts';
import { ReviewsController, ShopperReviewsController } from './reviews.controller.ts';

const input = (parts: object) => parts as never;
const refusal = (code: string) => ({ error: { code } });
const GOOD = { rating: 5, title: 'Bright', body: 'A lovely lamp.', authorName: 'Ada' };
const TOKEN = 'a'.repeat(43);
const CALLER = {
  context: { storeId: STORE, actor: { kind: 'storefront', client: 'first_party' } },
} as never;

function setup(allowed = true) {
  const bed = reviewsTestbed();
  const taken: string[] = [];
  const staff = new ReviewsController(bed.reviews);
  // The bed's order has a token of its own; the routes take one of the contract's shape.
  const reviews = {
    itemsOf: () => bed.reviews.itemsOf('token'),
    write: (_token: string, ...rest: [Uuid, typeof GOOD]) => bed.reviews.write('token', ...rest),
  };
  const shopper = new ShopperReviewsController(reviews as never, countedUnits().units, {
    take: (key: string) => {
      taken.push(key);
      return Promise.resolve({ allowed, retryAfterSeconds: 60 });
    },
  } as never);
  const write = (productId: Uuid, orderToken = TOKEN) =>
    shopper.write(
      CALLER,
      input({
        params: { orderToken, productId: encodeTypeId(ID_PREFIXES.product, productId) },
        body: GOOD,
      }),
      '203.0.113.9',
      undefined,
    );
  return { bed, shopper, staff, taken, write };
}

describe('the review routes (CAT-011)', () => {
  it('let whoever has the order write, and staff decide and delete', async () => {
    const { bed, shopper, staff, taken, write } = setup();
    const written = await write(bed.lamp);
    expect(writeReview.responses[200].parse(written)).toEqual(written);
    expect(taken.length).toBeGreaterThan(0);
    const items = await shopper.ofOrder(CALLER, input({ params: { orderToken: TOKEN } }));
    expect(items.data).toMatchObject([{ review: { rating: 5 } }, { review: null }]);

    const list = (query: object) => staff.list(input({ query: { limit: 20, ...query } }));
    const listed = await list({ productId: encodeTypeId(ID_PREFIXES.product, bed.lamp) });
    expect(listReviews.responses[200].parse(listed)).toEqual(listed);
    const [review] = listed.data;
    const params = { reviewId: review?.id };
    expect(await staff.moderate(input({ params, body: { status: 'rejected' } }))).toMatchObject({
      status: 'rejected',
      order: { name: '#1001' },
    });
    await staff.delete(input({ params }));
    expect((await list({})).data).toEqual([]);
    await expect(staff.delete(input({ params }))).rejects.toMatchObject(refusal('not_found'));
  });

  it('list a page at a time', async () => {
    const { bed, staff, write } = setup();
    await write(bed.lamp);
    await write(bed.shade);
    const page = await staff.list(input({ query: { limit: 1 } }));

    expect(page).toMatchObject({ data: [{ rating: 5 }], page: { hasMore: true } });
    await expect(
      staff.list(input({ query: { limit: 1, cursor: page.page.nextCursor } })),
    ).resolves.toBeDefined();
  });

  it('take no token of another shape, and no flood', async () => {
    const { bed, taken, write } = setup();
    await expect(write(bed.lamp, 'guess')).rejects.toMatchObject(refusal('not_found'));
    expect(taken).toEqual([]);

    const flooded = setup(false);
    await expect(flooded.write(flooded.bed.lamp)).rejects.toMatchObject(refusal('rate_limited'));
    expect(flooded.bed.rows.size).toBe(0);
  });
});

describe('the events of reviews', () => {
  it('are written to the outbox of the open unit of work, by whom they are', async () => {
    const rows: Record<string, unknown>[] = [];
    const transaction = {
      insert: () => ({
        values: (row: Record<string, unknown>) => {
          rows.push(row);
          return Promise.resolve();
        },
      }),
    };
    const id = '0193a9c4-1a2b-7c3d-8e4f-0000000000b1' as Uuid;
    const now = new Date('2026-12-25T00:00:00.000Z');
    const events = reviewEvents({
      context: { storeId: STORE, actor: { kind: 'user', userId: id } } as never,
      controlTransaction: () => transaction as never,
    });
    await events.changed({ id, productId: id }, now);
    await events.requested(id, now);

    expect(rows).toMatchObject([
      { type: 'review.changed', storeId: STORE, actorType: 'user', actorId: id },
      { type: 'review.requested', storeId: STORE, actorType: 'system', aggregateId: id },
    ]);
  });
});

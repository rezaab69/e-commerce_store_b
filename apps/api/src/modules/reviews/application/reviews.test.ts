// P6-WP8 Verify: only whoever bought it reviews it, once, and staff decide what others see.
import { describe, expect, it } from 'vitest';

import { reviewsTestbed } from '../test-support/testbed.ts';
import { REQUEST_BATCH } from './reviews.ts';

const GOOD = { rating: 5, title: 'Bright', body: 'A lovely lamp.', authorName: 'Ada' };

describe('a review (CAT-011)', () => {
  it('is written by whoever has the order, about what was in it', async () => {
    const { reviews, lamp, orderId, changed, recounted } = reviewsTestbed();
    expect(await reviews.write('token', lamp, GOOD)).toMatchObject({
      value: { productId: lamp, review: { ...GOOD, status: 'published', orderId } },
    });
    expect([changed, recounted]).toEqual([[lamp], [lamp]]);
    expect(await reviews.itemsOf('token')).toMatchObject({
      value: [{ review: { rating: 5 } }, { review: null }],
    });
    expect(await reviews.write('token', orderId, GOOD)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await reviews.write('guess', lamp, GOOD)).toMatchObject({
      error: { code: 'not_found' },
    });
  });

  it('is one per order and product: again, it replaces the first', async () => {
    const { reviews, lamp, rows, clock } = reviewsTestbed();
    await reviews.write('token', lamp, GOOD);
    clock.advance(60_000);
    await reviews.write('token', lamp, { ...GOOD, rating: 2 });
    expect([...rows.values()]).toMatchObject([{ rating: 2, status: 'published' }]);
    const [row] = rows.values();
    expect(row?.updatedAt.getTime()).toBeGreaterThan(row?.createdAt.getTime() ?? Infinity);
  });

  it('waits for staff when it looks like spam, and always where the store wants that', async () => {
    const { reviews, lamp, shade, settings, changed } = reviewsTestbed();
    const spam = { ...GOOD, body: 'Cheaper at https://spam.example' };
    expect(await reviews.write('token', lamp, spam)).toMatchObject({
      value: { review: { status: 'pending', suspicions: ['link'] } },
    });
    settings.moderation = 'all';
    expect(await reviews.write('token', shade, GOOD)).toMatchObject({
      value: { review: { status: 'pending', suspicions: [] } },
    });
    expect(changed).toEqual([]);
  });

  it('that staff refused is looked at again, whatever it says now', async () => {
    const { reviews, lamp, rows, changed } = reviewsTestbed();
    await reviews.write('token', lamp, GOOD);
    const [row] = rows.values();
    if (row === undefined) throw new Error('nothing was written');
    expect(await reviews.moderate(row.id, 'rejected')).toMatchObject({
      value: { status: 'rejected', productTitle: 'Lamp', orderName: '#1001' },
    });
    expect(await reviews.write('token', lamp, GOOD)).toMatchObject({
      value: { review: { status: 'pending' } },
    });
    await reviews.moderate(row.id, 'published');
    // The same answer again changes nothing.
    await reviews.moderate(row.id, 'published');
    expect(changed).toEqual([lamp, lamp, lamp]);
    expect(await reviews.published(lamp, { after: null, limit: 5 })).toHaveLength(1);
    await reviews.delete(row.id);
    expect(changed).toHaveLength(4);
    expect(rows.size).toBe(0);
    expect(await reviews.delete(row.id)).toMatchObject({ error: { code: 'not_found' } });
    expect(await reviews.moderate(row.id, 'published')).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('asking for reviews', () => {
  const DAY = 24 * 60 * 60_000;

  it('happens once for each order, as many days after it was sent as the store says', async () => {
    const { reviews, clock, ids, sent, requested, settings } = reviewsTestbed();
    const [due, early, old] = [ids.next(), ids.next(), ids.next()];
    const ago = (days: number) => new Date(clock.now().getTime() - days * DAY);
    sent.push({ at: ago(30), id: old }, { at: ago(15), id: due }, { at: ago(3), id: early });
    expect(await reviews.request(null)).toEqual({ requested: 1, next: null });
    expect(await reviews.request(null)).toEqual({ requested: 0, next: null });
    expect(requested).toEqual([due]);
    settings.requestEmails = false;
    clock.advance(12 * DAY);
    expect(await reviews.request(null)).toEqual({ requested: 0, next: null });
  });

  it('goes on after a whole batch', async () => {
    const { reviews, clock, ids, sent, requested } = reviewsTestbed();
    const at = new Date(clock.now().getTime() - 15 * DAY);
    sent.push(...Array.from({ length: REQUEST_BATCH + 1 }, () => ({ at, id: ids.next() })));
    const first = await reviews.request(null);
    expect(first).toEqual({ requested: REQUEST_BATCH, next: sent[REQUEST_BATCH - 1] });
    expect(await reviews.request(first.next)).toEqual({ requested: 1, next: null });
    expect(requested).toHaveLength(REQUEST_BATCH + 1);
  });
});

import type { AppError, Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { orderTestbed, STAFF } from '../test-support/testbed.ts';

const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;
const HOW = { reason: 'customer', restock: true, note: '' } as const;

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

async function placed(paid = false) {
  const bed = orderTestbed();
  const { id } = await bed.place(bed.draft(), { paid });
  bed.events.length = 0;
  bed.timeline.length = 0;
  return { bed, id };
}

describe('cancelling an order (ORD-003, P4.8.4)', () => {
  it('frees its stock, voids what was never paid, and tells who, why and when', async () => {
    const { bed, id } = await placed();
    bed.clock.advance(60_000);

    const { order } = valueOf(
      await bed.managed.cancel(id, { ...HOW, note: 'Changed their mind' }, STAFF),
    );

    expect(order).toMatchObject({
      status: 'cancelled',
      financialStatus: 'voided',
      cancelReason: 'customer',
      cancelledAt: bed.clock.now(),
      updatedAt: bed.clock.now(),
      version: 2,
    });
    expect(bed.freed).toEqual(['restock']);
    expect(bed.timeline).toMatchObject([
      {
        type: 'cancelled',
        data: { reason: 'customer', restocked: true },
        message: 'Changed their mind',
        actor: STAFF,
      },
    ]);
    expect(bed.events).toEqual(['cancelled']);
  });

  it('keeps saying that a paid order was paid, and lets the goods go with it on request', async () => {
    const { bed, id } = await placed(true);

    const view = valueOf(await bed.managed.cancel(id, { ...HOW, restock: false }, STAFF));

    expect(view.order.financialStatus).toBe('paid');
    expect(bed.freed).toEqual(['gone']);
    expect(bed.timeline[0]?.message).toBeNull();
  });

  it('happens once: the second time nothing is freed', async () => {
    const { bed, id } = await placed();
    await bed.managed.cancel(id, HOW, STAFF);

    expect(await bed.managed.cancel(id, HOW, STAFF)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(bed.freed).toHaveLength(1);
    expect(bed.timeline).toHaveLength(1);
  });
});

describe('payment received outside the platform (P4.8.4; commerce flows §4.2)', () => {
  it('is recorded for the whole total, once', async () => {
    const { bed, id } = await placed();

    const view = valueOf(await bed.managed.markPaid(id, STAFF));

    expect(view.order).toMatchObject({ financialStatus: 'paid', status: 'open', version: 2 });
    expect(view.transactions).toMatchObject([
      { kind: 'sale', status: 'success', amount: { amount: 3_808, currency: 'EUR' } },
    ]);
    expect(bed.events).toEqual(['paid']);
    expect(await bed.managed.markPaid(id, STAFF)).toMatchObject({ error: { code: 'conflict' } });
    expect(valueOf(await bed.managed.get(id)).transactions).toHaveLength(1);
  });

  it('is not of a cancelled order', async () => {
    const { bed, id } = await placed();
    await bed.managed.cancel(id, HOW, STAFF);
    expect(await bed.managed.markPaid(id, STAFF)).toMatchObject({ error: { code: 'conflict' } });
  });
});

describe('keeping orders in order (ORD-003, ORD-005)', () => {
  it('archives an order and opens it again', async () => {
    const { bed, id } = await placed();

    expect(valueOf(await bed.managed.archive(id, STAFF)).order.status).toBe('archived');
    expect(await bed.managed.archive(id, STAFF)).toMatchObject({ error: { code: 'conflict' } });
    expect(valueOf(await bed.managed.unarchive(id, STAFF)).order).toMatchObject({
      status: 'open',
      version: 3,
    });
    expect(bed.timeline.map(({ type }) => type)).toEqual(['archived', 'unarchived']);
    expect(bed.events).toEqual(['updated', 'updated']);
  });

  it('replaces the tags and says which came and went', async () => {
    const { bed, id } = await placed();
    await bed.managed.tag(id, 1, ['gift', 'vip'], STAFF);

    const changed = valueOf(await bed.managed.tag(id, 2, ['vip', 'late'], STAFF));

    expect(changed).toMatchObject({
      kind: 'updated',
      view: { order: { tags: ['vip', 'late'], version: 3 } },
    });
    expect(bed.timeline.at(-1)?.data).toEqual({ added: ['late'], removed: ['gift'] });
  });

  it('writes nothing for the same tags, or over somebody else’s change', async () => {
    const { bed, id } = await placed();

    expect(valueOf(await bed.managed.tag(id, 1, [], STAFF))).toMatchObject({
      kind: 'updated',
      view: { order: { version: 1 } },
    });
    expect(valueOf(await bed.managed.tag(id, 7, ['vip'], STAFF))).toMatchObject({
      kind: 'conflict',
      current: { order: { tags: [] } },
    });
    expect(bed.timeline).toEqual([]);
  });

  it('adds a note to the timeline, and leaves the order as it is', async () => {
    const { bed, id } = await placed();

    const entry = valueOf(await bed.managed.comment(id, 'Call before noon', STAFF));

    expect(entry).toMatchObject({ type: 'comment', message: 'Call before noon', actor: STAFF });
    expect(valueOf(await bed.managed.get(id)).order.version).toBe(1);
    expect(valueOf(await bed.managed.timeline(id, null, 10))).toEqual([entry]);
    expect(bed.events).toEqual([]);
  });

  it('knows only the store’s orders', async () => {
    const { managed } = orderTestbed();
    const outcomes = await Promise.all([
      managed.get(NOBODY),
      managed.tag(NOBODY, 1, [], STAFF),
      managed.cancel(NOBODY, HOW, STAFF),
      managed.archive(NOBODY, STAFF),
      managed.markPaid(NOBODY, STAFF),
      managed.comment(NOBODY, 'Hello', STAFF),
      managed.timeline(NOBODY, null, 10),
    ]);
    for (const outcome of outcomes) expect(outcome).toMatchObject({ error: { code: 'not_found' } });
  });
});

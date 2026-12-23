import type { AppError, Result, Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { orderTestbed, STAFF } from '../test-support/testbed.ts';

const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;
const TRACKING = {
  trackingCompany: 'DHL',
  trackingNumber: '1Z',
  trackingUrl: 'https://post.example/1Z',
};
const UNTRACKED = { trackingCompany: '', trackingNumber: '', trackingUrl: '' };

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** A lamp and a mug, one of each. */
async function placed(change: Parameters<ReturnType<typeof orderTestbed>['draft']>[0] = {}) {
  const bed = orderTestbed();
  const { id } = await bed.place(bed.draft(change), { paid: true });
  bed.events.length = 0;
  bed.timeline.length = 0;
  const [lamp, mug] = bed.stored[0]?.lines ?? [];
  if (lamp === undefined || mug === undefined) throw new Error('No lines');
  const send = (lines: readonly { lineId: Uuid; quantity: number }[], tracking = UNTRACKED) =>
    bed.sending.fulfill(id, { ...tracking, lines }, STAFF);
  return { bed, id, lamp, mug, send };
}

describe('sending an order (P4.9.2; FUL-002)', () => {
  it('goes out in parts, each leaving the stock, until nothing is left', async () => {
    const { bed, lamp, mug, send } = await placed();

    const first = valueOf(await send([{ lineId: lamp.id, quantity: 1 }], TRACKING));
    expect(first.order).toMatchObject({ fulfillmentStatus: 'partially_fulfilled', version: 2 });
    expect(first.fulfillments).toMatchObject([
      { ...TRACKING, status: 'shipped', lines: [{ lineId: lamp.id, quantity: 1 }] },
    ]);

    const second = valueOf(await send([{ lineId: mug.id, quantity: 1 }]));
    expect(second.order.fulfillmentStatus).toBe('fulfilled');
    expect(second.lines.map(({ fulfilled }) => fulfilled)).toEqual([1, 1]);

    expect(bed.moved).toEqual([
      { variantId: lamp.variantId, quantity: 1, as: 'sent' },
      { variantId: mug.variantId, quantity: 1, as: 'sent' },
    ]);
    expect(bed.timeline).toMatchObject([
      { type: 'fulfilled', data: { units: 1 }, actor: STAFF },
      { type: 'fulfilled', data: { units: 1 } },
    ]);
    expect(bed.events).toEqual(['fulfilled', 'fulfilled']);
    expect(await send([{ lineId: mug.id, quantity: 1 }])).toMatchObject({
      error: { code: 'conflict' },
    });
  });

  it('refuses units that are not there to send, and then moves nothing', async () => {
    const { bed, lamp, mug, send } = await placed();

    const refused = await send([
      { lineId: lamp.id, quantity: 1 },
      { lineId: mug.id, quantity: 2 },
      { lineId: NOBODY, quantity: 1 },
    ]);

    expect(refused).toMatchObject({
      error: {
        code: 'validation_error',
        issues: [
          { path: 'lines.1.quantity', code: 'above_maximum' },
          { path: 'lines.2.lineId', code: 'unknown' },
        ],
      },
    });
    expect([bed.moved, bed.events]).toEqual([[], []]);
  });

  it('sends nothing of an order that is not open, or whose refund is undecided', async () => {
    const { bed, id, lamp, send } = await placed();
    const lines = [{ lineId: lamp.id, quantity: 1 }];
    await bed.managed.archive(id, STAFF);
    expect(await send(lines)).toMatchObject({ error: { code: 'conflict' } });
    await bed.managed.unarchive(id, STAFF);
    const refund = { lines: [], shippingAmount: 0, amount: 1, note: '' } as const;
    valueOf(
      await bed.refunds.request(id, { ...refund, method: 'provider', reason: 'other' }, STAFF),
    );

    expect(await send(lines)).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'refund_pending' } },
    });
  });

  it('does not send what needs no shipping', async () => {
    const bed = orderTestbed();
    const draft = bed.draft();
    const { id } = await bed.place({
      ...draft,
      lines: draft.lines.map((line) => ({ ...line, requiresShipping: false })),
    });
    const lines = (bed.stored[0]?.lines ?? []).map((line) => ({ lineId: line.id, quantity: 1 }));
    expect(await bed.sending.fulfill(id, { ...UNTRACKED, lines }, STAFF)).toMatchObject({
      error: { code: 'conflict' },
    });
  });
});

describe('tracking what was sent (P4.9.4)', () => {
  it('changes what is given, tells it once, and writes nothing for the same', async () => {
    const { bed, id, lamp, send } = await placed();
    const { fulfillments } = valueOf(await send([{ lineId: lamp.id, quantity: 1 }], TRACKING));
    const fulfillmentId = fulfillments[0]?.id ?? NOBODY;
    bed.events.length = 0;

    const track = (trackingNumber: string) =>
      bed.sending.track(id, fulfillmentId, { trackingNumber }, STAFF);
    const changed = valueOf(await track('2Z'));
    expect(changed.fulfillments).toMatchObject([{ ...TRACKING, trackingNumber: '2Z' }]);
    expect(changed.order.version).toBe(3);
    expect(valueOf(await track('2Z')).order.version).toBe(3);

    expect(bed.timeline.at(-1)?.type).toBe('tracking_changed');
    expect(bed.events).toEqual(['tracking_updated']);
  });

  it('knows only what this order sent', async () => {
    const { bed, id } = await placed();
    expect(await bed.sending.track(id, NOBODY, TRACKING, STAFF)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await bed.sending.track(NOBODY, NOBODY, TRACKING, STAFF)).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

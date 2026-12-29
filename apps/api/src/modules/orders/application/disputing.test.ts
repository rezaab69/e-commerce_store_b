import { type AppError, money, type Result } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { orderTestbed, STAFF } from '../test-support/testbed.ts';

const RESPOND_BY = new Date('2027-01-05T12:00:00.000Z');
const DISPUTE = { reason: 'fraudulent', status: 'needs_response', respondBy: RESPOND_BY } as const;

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** An order of 38.08. */
async function placed({ paid = true } = {}) {
  const bed = orderTestbed();
  const { id } = await bed.place(bed.draft(), { paid });
  bed.timeline.length = 0;
  return { bed, id };
}

describe('disputes that staff record (PAY-010)', () => {
  it('are shown on the order and its timeline, and move no money', async () => {
    const { bed, id } = await placed();
    const view = valueOf(await bed.disputes.record(id, { ...DISPUTE, amount: 3_808 }, STAFF));

    expect(view.disputes).toMatchObject([{ ...DISPUTE, amount: money(3_808, 'EUR') }]);
    expect(view.order.financialStatus).toBe('paid');
    expect(bed.timeline).toMatchObject([
      {
        type: 'dispute_opened',
        actor: STAFF,
        data: { disputeStatus: 'needs_response', amount: { amount: 3_808, currency: 'EUR' } },
      },
    ]);
  });

  it('are of money that was paid, and of no more than that', async () => {
    const unpaid = await placed({ paid: false });
    expect(
      await unpaid.bed.disputes.record(unpaid.id, { ...DISPUTE, amount: 1 }, STAFF),
    ).toMatchObject({ ok: false, error: { code: 'conflict', meta: { reason: 'not_paid' } } });

    const { bed, id } = await placed();
    expect(await bed.disputes.record(id, { ...DISPUTE, amount: 3_809 }, STAFF)).toMatchObject({
      ok: false,
      error: { code: 'validation_error' },
    });
    expect(bed.timeline).toEqual([]);
  });

  it('go on as staff say, and keep what is not named', async () => {
    const { bed, id } = await placed();
    const [dispute] = valueOf(
      await bed.disputes.record(id, { ...DISPUTE, amount: 100 }, STAFF),
    ).disputes;
    if (dispute === undefined) throw new Error('No dispute');
    const view = valueOf(await bed.disputes.change(id, dispute.id, { status: 'won' }, STAFF));

    expect(view.disputes).toMatchObject([{ status: 'won', respondBy: RESPOND_BY }]);
    expect(bed.timeline.at(-1)).toMatchObject({
      type: 'dispute_changed',
      data: { disputeStatus: 'won' },
    });
    expect(await bed.disputes.change(id, id, { status: 'won' }, STAFF)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('leave those a provider reports to the provider', async () => {
    const { bed, id } = await placed();
    const [dispute] = valueOf(
      await bed.disputes.record(id, { ...DISPUTE, amount: 100 }, STAFF),
    ).disputes;
    if (dispute === undefined) throw new Error('No dispute');
    bed.reported.set(dispute.id, { ...dispute, providerRef: 'dp_1' });

    expect(await bed.disputes.change(id, dispute.id, { status: 'won' }, STAFF)).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'provider_dispute' } },
    });
  });

  it('stop at twenty of one order', async () => {
    const { bed, id } = await placed();
    for (let count = 0; count < 20; count += 1) {
      valueOf(await bed.disputes.record(id, { ...DISPUTE, amount: 1 }, STAFF));
    }
    expect(await bed.disputes.record(id, { ...DISPUTE, amount: 1 }, STAFF)).toMatchObject({
      ok: false,
      error: { meta: { reason: 'dispute_limit' } },
    });
  });

  it('come from a provider onto the timeline as the system’s', async () => {
    const { bed, id } = await placed();
    await bed.disputes.tell(id, { isNew: true, status: 'needs_response', amount: money(5, 'EUR') });
    await bed.disputes.tell(id, { isNew: false, status: 'lost', amount: money(5, 'EUR') });

    expect(bed.timeline).toMatchObject([
      { type: 'dispute_opened', actor: { type: 'system' } },
      { type: 'dispute_changed', data: { disputeStatus: 'lost' } },
    ]);
  });
});

import { appError, type AppError, type Result, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { orderTestbed, STAFF } from '../test-support/testbed.ts';

const CONTEXT: StoreContext = {
  storeId: '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid,
  actor: { kind: 'system', task: 'test' },
};
const HOUR = 3_600_000;

function valueOf<T>(result: Result<T, AppError>): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

/** An order whose payment is held for a week. */
async function held() {
  const bed = orderTestbed();
  const { id } = await bed.place(bed.draft(), { held: true });
  bed.bank.until = new Date(bed.clock.now().getTime() + 7 * 24 * HOUR);
  const placed = { timeline: bed.timeline.map(({ type }) => type), events: [...bed.events] };
  bed.timeline.length = 0;
  bed.events.length = 0;
  const order = () => bed.stored[0]?.order;
  const told = () => bed.timeline.map(({ type }) => type);
  return { bed, id, order, placed, told };
}

describe('a payment that is held (PAY-009; P6.7.5)', () => {
  it('makes an order that says so, and is not paid', async () => {
    const { bed, order, placed, id } = await held();
    expect(order()).toMatchObject({ financialStatus: 'authorized', paymentAction: null });
    expect(placed).toEqual({ timeline: ['placed', 'authorized'], events: ['placed'] });
    expect(valueOf(await bed.managed.get(id)).heldUntil).toEqual(bed.bank.until);
    // Its money has to be given up before it can be cancelled.
    expect(
      await bed.managed.cancel(id, { reason: 'other', restock: true, note: '' }, STAFF),
    ).toMatchObject({ error: { code: 'conflict' } });
  });

  it('is taken by the worker once staff ask, and the order is then paid', async () => {
    const { bed, id, order, told } = await held();
    valueOf(await bed.managed.askOfPayment(id, 'capture', STAFF));
    expect(order()).toMatchObject({ financialStatus: 'authorized', paymentAction: 'capture' });
    expect(bed.events).toEqual(['payment_action_requested']);
    expect(await bed.managed.askOfPayment(id, 'void', STAFF)).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'payment_busy' } },
    });

    valueOf(await bed.holding.act(CONTEXT, id));
    expect(bed.bank.asked).toEqual(['capture']);
    expect(order()).toMatchObject({ financialStatus: 'paid', paymentAction: null });
    expect(told()).toEqual(['capture_requested', 'paid']);
    expect(bed.events).toEqual(['payment_action_requested', 'paid']);
    // The job delivered again finds nothing to do.
    valueOf(await bed.holding.act(CONTEXT, id));
    expect(bed.bank.asked).toEqual(['capture']);
  });

  it('is given up on request, after which the order can be cancelled', async () => {
    const { bed, id, order, told } = await held();
    valueOf(await bed.managed.askOfPayment(id, 'void', STAFF));
    valueOf(await bed.holding.act(CONTEXT, id));
    expect(order()).toMatchObject({ status: 'open', financialStatus: 'voided' });
    expect(told()).toEqual(['void_requested', 'voided']);
    const { order: cancelled } = valueOf(
      await bed.managed.cancel(id, { reason: 'other', restock: true, note: '' }, STAFF),
    );
    expect(cancelled.status).toBe('cancelled');
  });

  it('is asked for again while the provider is away', async () => {
    const { bed, id, order } = await held();
    valueOf(await bed.managed.askOfPayment(id, 'capture', STAFF));
    bed.bank.refusal = appError('provider_unavailable', 'Away.');
    expect(await bed.holding.act(CONTEXT, id)).toMatchObject({
      error: { code: 'provider_unavailable' },
    });
    expect(order()?.paymentAction).toBe('capture');
  });

  it('can be asked for again when the provider refused, and stays held', async () => {
    const { bed, id, order, told } = await held();
    valueOf(await bed.managed.askOfPayment(id, 'capture', STAFF));
    bed.bank.refusal = appError('payment_failed', 'No.');
    valueOf(await bed.holding.act(CONTEXT, id));
    expect(order()).toMatchObject({ financialStatus: 'authorized', paymentAction: null });
    expect(told()).toEqual(['capture_requested', 'capture_failed']);
    valueOf(await bed.managed.askOfPayment(id, 'capture', STAFF));
  });

  it('that ended before it was taken voids the order', async () => {
    const { bed, id, order } = await held();
    valueOf(await bed.managed.askOfPayment(id, 'capture', STAFF));
    bed.bank.refusal = appError('payment_failed', 'Too late.');
    bed.bank.status = 'expired';
    valueOf(await bed.holding.act(CONTEXT, id));
    expect(order()).toMatchObject({ financialStatus: 'voided', paymentAction: null });
  });

  it('is told of once, two days before it ends', async () => {
    const { bed, told } = await held();
    bed.clock.advance(4 * 24 * HOUR);
    expect(await bed.holding.review(CONTEXT)).toEqual({ reminded: 0, failures: [] });
    bed.clock.advance(25 * HOUR);
    expect(await bed.holding.review(CONTEXT)).toEqual({ reminded: 1, failures: [] });
    expect(await bed.holding.review(CONTEXT)).toEqual({ reminded: 0, failures: [] });
    expect(told()).toEqual(['capture_due']);
    expect(bed.events).toEqual(['capture_due']);
  });

  it('that its provider gave back is found by the hourly look', async () => {
    const { bed, order } = await held();
    bed.bank.status = 'expired';
    expect(await bed.holding.review(CONTEXT)).toEqual({ reminded: 0, failures: [] });
    expect(order()?.financialStatus).toBe('voided');
  });

  it('leaves an order alone that was paid at once', async () => {
    const bed = orderTestbed();
    const { id } = await bed.place(bed.draft(), { paid: true });
    expect(await bed.managed.askOfPayment(id, 'capture', STAFF)).toMatchObject({
      error: { code: 'conflict' },
    });
    const before = bed.stored[0]?.order;
    await bed.holding.follow(CONTEXT, { id, status: 'captured' });
    await bed.holding.follow(CONTEXT, { id, status: 'pending' });
    expect(bed.stored[0]?.order).toEqual(before);
  });
});

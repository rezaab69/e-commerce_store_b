import { type EventEnvelope, orderPlaced } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it, vi } from 'vitest';

import type { OrderTotals } from '../../customers/index.ts';
import { orderTestbed } from '../test-support/testbed.ts';
import { CustomerTotalsSubscriber } from './customer-totals.subscriber.ts';

const CUSTOMER = '0193a9c4-1a2b-7c3d-8e4f-0000000000cc' as Uuid;

const placedEvent = (orderId: string): EventEnvelope => ({
  id: 'evt_01jd2m4q7r8s9t0v1w2x3y4z5a',
  type: orderPlaced.type,
  version: 1,
  storeId: 'store_01jcz7k2n4p6q8r0s2t4v6w8xy',
  occurredAt: '2026-12-22T10:00:00.000Z',
  actor: { type: 'system', id: null },
  data: { orderId, test: false },
});

function subscriber() {
  const bed = orderTestbed();
  const recount = vi.fn(async (_id: Uuid, count: () => Promise<OrderTotals>) => {
    await count();
  });
  const tell = vi.fn(() => Promise.resolve());
  return {
    bed,
    recount,
    tell,
    handler: new CustomerTotalsSubscriber(() => bed.repository, { recount, tell }),
  };
}

describe('the totals of customers (P4.8.6)', () => {
  it('are counted again for the customer of the order', async () => {
    const { bed, recount, tell, handler } = subscriber();
    const { id, name } = await bed.place(bed.draft(), { customerId: CUSTOMER });
    const event = placedEvent(encodeTypeId(ID_PREFIXES.order, id));

    await handler.handle(event);

    expect(recount).toHaveBeenCalledExactlyOnceWith(CUSTOMER, expect.any(Function));
    // …and the order is news in the customer's timeline, but not that it was paid.
    const news = { orderId: id, orderName: name, key: event.id, at: new Date(event.occurredAt) };
    expect(tell).toHaveBeenCalledExactlyOnceWith(CUSTOMER, {
      ...news,
      type: 'order_placed',
      actor: { type: 'system', id: null },
    });
    await handler.handle({
      ...event,
      type: 'order.cancelled',
      actor: { type: 'user', id: encodeTypeId(ID_PREFIXES.user, CUSTOMER) },
    });
    expect(tell).toHaveBeenLastCalledWith(CUSTOMER, {
      ...news,
      type: 'order_cancelled',
      actor: { type: 'user', id: CUSTOMER },
    });
    await handler.handle({ ...event, type: 'order.paid' });
    expect(tell).toHaveBeenCalledTimes(2);
  });

  it('stay as they are for an order without a customer', async () => {
    const { bed, recount, handler } = subscriber();
    const { id } = await bed.place(bed.draft());

    await handler.handle(placedEvent(encodeTypeId(ID_PREFIXES.order, id)));

    expect(recount).not.toHaveBeenCalled();
  });
});

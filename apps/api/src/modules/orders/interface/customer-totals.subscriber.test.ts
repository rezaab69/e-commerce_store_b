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
  return {
    bed,
    recount,
    handler: new CustomerTotalsSubscriber(() => bed.repository, { recount }),
  };
}

describe('the totals of customers (P4.8.6)', () => {
  it('are counted again for the customer of the order', async () => {
    const { bed, recount, handler } = subscriber();
    const { id } = await bed.place(bed.draft(), { customerId: CUSTOMER });

    await handler.handle(placedEvent(encodeTypeId(ID_PREFIXES.order, id)));

    expect(recount).toHaveBeenCalledExactlyOnceWith(CUSTOMER, expect.any(Function));
  });

  it('stay as they are for an order without a customer', async () => {
    const { bed, recount, handler } = subscriber();
    const { id } = await bed.place(bed.draft());

    await handler.handle(placedEvent(encodeTypeId(ID_PREFIXES.order, id)));

    expect(recount).not.toHaveBeenCalled();
  });
});

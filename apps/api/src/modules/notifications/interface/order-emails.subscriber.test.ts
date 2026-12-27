import {
  type EventEnvelope,
  fulfillmentUpdated,
  orderCancelled,
  orderFulfilled,
  orderPlaced,
  orderRefunded,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { AnnounceOrders } from '../application/announcing.ts';
import { notificationTestbed, ORDER, REFUND, SHIPMENT, STORE } from '../test-support/testbed.ts';
import { OrderEmailsSubscriber } from './order-emails.subscriber.ts';

const orderId = encodeTypeId(ID_PREFIXES.order, ORDER);
const fulfillmentId = encodeTypeId(ID_PREFIXES.fulfillment, SHIPMENT);
const refundId = encodeTypeId(ID_PREFIXES.refund, REFUND);
const EVENT = '0193a9c4-1a2b-7c3d-8e4f-0000000000e1' as Uuid;

function event(type: string, data: Record<string, unknown>): EventEnvelope {
  return {
    id: encodeTypeId(ID_PREFIXES.event, EVENT),
    type,
    version: 1,
    storeId: encodeTypeId(ID_PREFIXES.store, STORE),
    occurredAt: '2026-12-22T10:00:00.000Z',
    actor: { type: 'system', id: null },
    data: { orderId, test: false, ...data },
  };
}

function subscriber() {
  const bed = notificationTestbed();
  const subject = new OrderEmailsSubscriber(
    new AnnounceOrders(bed.deps),
    { find: () => Promise.resolve(bed.store.notice) },
    { context: { storeId: STORE, actor: { kind: 'system', task: 'test' } } },
    bed.deps.copying,
  );
  return { ...bed, subject };
}

describe('the events somebody is emailed about (P4.10.1)', () => {
  it.each([
    [orderPlaced.type, {}, 'order_confirmation', null],
    [orderCancelled.type, { reason: 'customer', restocked: true }, 'order_cancelled', null],
    [orderFulfilled.type, { fulfillmentId }, 'shipping_confirmation', SHIPMENT],
    [fulfillmentUpdated.type, { fulfillmentId }, 'shipping_update', SHIPMENT],
    [
      orderRefunded.type,
      { refundId, amount: { amount: 500, currency: 'EUR' } },
      'order_refunded',
      REFUND,
    ],
  ])('%s becomes the shopper’s email', async (type, data, email, detailId) => {
    const { subject, log } = subscriber();
    await subject.handle(event(type, data));

    expect(log.rows).toMatchObject([
      {
        type: email,
        toEmail: 'ada@example.com',
        detailId,
        related: { type: 'order', id: ORDER },
        dedupeKey: `${EVENT}:${email}:shopper`,
      },
    ]);
  });

  it('listens to those events and no others', () => {
    expect(subscriber().subject.events.map(({ type }) => type)).toEqual([
      'order.placed',
      'order.cancelled',
      'order.fulfilled',
      'fulfillment.updated',
      'order.refunded',
      'order.capture_due',
    ]);
  });

  it('has nobody to write to about an order that is gone', async () => {
    const { subject, store, log } = subscriber();
    store.notice = null;
    await subject.handle(event(orderPlaced.type, {}));

    expect(log.rows).toEqual([]);
  });

  it('gives up on an identifier of another kind', async () => {
    const { subject } = subscriber();
    const wrong = event(orderPlaced.type, { orderId: refundId });

    await expect(subject.handle(wrong)).rejects.toThrow();
  });
});

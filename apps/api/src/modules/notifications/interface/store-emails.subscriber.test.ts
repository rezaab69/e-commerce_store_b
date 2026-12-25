// The events that become emails of Phase 6: each tells its use case which store and what.
import { checkoutAbandoned, draftOrderSent, reviewRequested, stockLow } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { countedUnits, EVENT, eventOf, STORE } from '../../../test-support/store-jobs.ts';
import { AnnounceDrafts } from '../application/announcing-drafts.ts';
import { notificationTestbed } from '../test-support/testbed.ts';
import { AbandonedCheckoutsSubscriber } from './abandoned-checkouts.subscriber.ts';
import { DraftOrdersSubscriber } from './draft-orders.subscriber.ts';
import { LowStockSubscriber } from './low-stock.subscriber.ts';
import { ReviewRequestsSubscriber } from './review-requests.subscriber.ts';

const SUBJECT = '0193a9c4-1a2b-7c3d-8e4f-0000000000b1' as Uuid;
const { units } = countedUnits();

function noted() {
  const calls: unknown[] = [];
  const note = (...asked: unknown[]) => {
    calls.push(asked);
    return Promise.resolve(1);
  };
  return { calls, note };
}

describe('an event that a use case answers with an email', () => {
  const cart = encodeTypeId(ID_PREFIXES.cart, SUBJECT);
  const order = encodeTypeId(ID_PREFIXES.order, SUBJECT);

  it('is an abandoned checkout', async () => {
    const { calls, note } = noted();
    const subscriber = new AbandonedCheckoutsSubscriber({ announce: note }, units);
    await subscriber.handle(eventOf(checkoutAbandoned.type, { cartId: cart }));

    expect(calls).toEqual([[STORE, SUBJECT]]);
    await expect(
      subscriber.handle(eventOf(checkoutAbandoned.type, { cartId: order })),
    ).rejects.toThrow();
  });

  it('is an order whose shopper is asked for a review', async () => {
    const { calls, note } = noted();
    const subscriber = new ReviewRequestsSubscriber({ announce: note }, units);
    await subscriber.handle(eventOf(reviewRequested.type, { orderId: order }));

    expect(calls).toEqual([[STORE, SUBJECT]]);
    await expect(
      subscriber.handle(eventOf(reviewRequested.type, { orderId: cart })),
    ).rejects.toThrow();
  });

  it('is stock that runs out', async () => {
    const { calls, note } = noted();
    const subscriber = new LowStockSubscriber({ execute: note }, units);
    await subscriber.handle(
      eventOf(stockLow.type, {
        digestId: SUBJECT,
        variantIds: [encodeTypeId(ID_PREFIXES.variant, SUBJECT)],
        count: 1,
      }),
    );

    expect(calls).toEqual([[STORE, SUBJECT]]);
  });
});

describe('a draft order that was sent (ORD-008)', () => {
  const sent = (draftCart: string) =>
    eventOf(draftOrderSent.type, {
      draftOrderId: encodeTypeId(ID_PREFIXES.draftOrder, SUBJECT),
      cartId: draftCart,
    });
  const subject = (email: string | null) => {
    const bed = notificationTestbed();
    const announce = new AnnounceDrafts(bed.deps, { recipientOf: () => Promise.resolve(email) });
    return { ...bed, subscriber: new DraftOrdersSubscriber(announce) };
  };
  const cart = encodeTypeId(ID_PREFIXES.cart, SUBJECT);

  it('is one email with its link, though the event comes twice', async () => {
    const { log, subscriber } = subject('ada@example.com');
    await subscriber.handle(sent(cart));
    await subscriber.handle(sent(cart));

    expect(log.rows).toMatchObject([
      {
        type: 'order_invoice',
        toEmail: 'ada@example.com',
        related: { type: 'cart', id: SUBJECT },
        dedupeKey: `order_invoice:${EVENT}`,
      },
    ]);
  });

  it('is none once nothing is left to pay', async () => {
    const { log, subscriber } = subject(null);
    await subscriber.handle(sent(cart));

    expect(log.rows).toEqual([]);
  });

  it('gives up on an identifier of another kind', async () => {
    const wrong = sent(encodeTypeId(ID_PREFIXES.order, SUBJECT));

    await expect(subject(null).subscriber.handle(wrong)).rejects.toThrow();
  });
});

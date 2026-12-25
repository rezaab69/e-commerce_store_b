import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { notificationTestbed, ORDER, person, SHIPMENT, STORE } from '../test-support/testbed.ts';
import { AnnounceContact, AnnounceLowStock, AnnounceOrders, type OrderNews } from './announcing.ts';

const EVENT = '0193a9c4-1a2b-7c3d-8e4f-0000000000e1' as Uuid;
const placed: OrderNews = {
  eventId: EVENT,
  what: 'placed',
  orderId: ORDER,
  detailId: null,
  shopperEmail: 'ada@example.com',
  isPickup: false,
};

function announcing() {
  const bed = notificationTestbed();
  const announce = new AnnounceOrders(bed.deps);
  return {
    ...bed,
    tell: (news: OrderNews) => announce.execute(STORE, news),
    asked: () => bed.log.rows.map(({ type, toEmail }) => [type, toEmail]),
  };
}

describe('the emails about an event (NTF-001)', () => {
  it('are one for the shopper and one for each owner when an order is placed', async () => {
    const { store, tell, asked, requested, log } = announcing();
    store.staff = [person('owner@example.com', true), person('bob@example.com')];

    expect(await tell(placed)).toBe(2);
    expect(asked()).toEqual([
      ['order_confirmation', 'ada@example.com'],
      ['staff_new_order', 'owner@example.com'],
    ]);
    expect(requested).toEqual(log.rows.map(({ id }) => id));
  });

  it('follow what each member of staff chose', async () => {
    const { store, chosen, tell, asked } = announcing();
    const [owner, bob] = [person('owner@example.com', true), person('bob@example.com')];
    store.staff = [owner, bob];
    chosen
      .set(owner.userId, { newOrder: false, lowStock: null })
      .set(bob.userId, { newOrder: true, lowStock: null });

    await tell(placed);

    expect(asked().slice(1)).toEqual([['staff_new_order', 'bob@example.com']]);
  });

  it('are asked for once, however often the event is handled', async () => {
    const { store, tell, requested } = announcing();
    store.staff = [person('owner@example.com', true)];

    await tell(placed);

    expect(await tell(placed)).toBe(0);
    expect(requested).toHaveLength(2);
  });

  it.each([
    ['cancelled', 'order_cancelled'],
    ['fulfilled', 'shipping_confirmation'],
    ['tracking_changed', 'shipping_update'],
    ['refunded', 'order_refunded'],
  ] as const)('is one for the shopper alone when it is %s', async (what, type) => {
    const { store, tell, log } = announcing();
    store.staff = [person('owner@example.com', true)];

    expect(await tell({ ...placed, what, detailId: SHIPMENT })).toBe(1);
    expect(log.rows).toMatchObject([
      {
        type,
        toEmail: 'ada@example.com',
        related: { type: 'order', id: ORDER },
        detailId: SHIPMENT,
      },
    ]);
  });
});

describe('a message of the contact form (CNT-006)', () => {
  const MESSAGE = '0193a9c4-1a2b-7c3d-8e4f-0000000000c1' as Uuid;

  it('goes to the store’s contact address, once', async () => {
    const { deps, asked, requested } = announcing();
    const contact = new AnnounceContact(deps);
    expect(await contact.execute(STORE, MESSAGE)).toBe(1);
    expect(await contact.execute(STORE, MESSAGE)).toBe(0);
    expect(asked()).toEqual([['staff_contact_message', 'hello@lamps.example.com']]);
    expect(requested).toHaveLength(1);
  });

  it('goes to the owners of a store without one', async () => {
    const { deps, store, asked } = announcing();
    store.contactEmail = '';
    store.staff = [person('owner@example.com', true), person('bob@example.com')];
    await new AnnounceContact(deps).execute(STORE, MESSAGE);
    expect(asked()).toEqual([['staff_contact_message', 'owner@example.com']]);
  });
});

describe('the emails about what runs out (INV-005)', () => {
  it('go once to owners, and to staff who asked for them', async () => {
    const { deps, store, chosen, log } = notificationTestbed();
    const [owner, bob, eve] = [
      person('owner@example.com', true),
      person('bob@example.com'),
      person('eve@example.com'),
    ];
    store.staff = [owner, bob, eve];
    chosen.set(bob.userId, { newOrder: false, lowStock: true });
    const announce = new AnnounceLowStock(deps);
    expect(await announce.execute(STORE, SHIPMENT)).toBe(2);
    expect(await announce.execute(STORE, SHIPMENT)).toBe(0);
    expect(log.rows.map(({ type, toEmail }) => [type, toEmail])).toEqual([
      ['staff_low_stock', 'owner@example.com'],
      ['staff_low_stock', 'bob@example.com'],
    ]);
  });
});

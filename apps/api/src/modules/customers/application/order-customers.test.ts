import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { customerTestbed } from '../test-support/testbed.ts';
import type { OrderContact } from './order-customers.ts';

const CONTACT: OrderContact = {
  customerId: null,
  email: 'ada@example.test',
  firstName: 'Ada',
  lastName: 'Lovelace',
  phone: '+49 30 1234',
  acceptsMarketing: false,
  locale: 'en',
};

async function customerOf(bed: ReturnType<typeof customerTestbed>, contact: OrderContact) {
  const view = await bed.useCases.get(await bed.orders.customerOf(contact));
  if (!view.ok) throw new Error('No customer');
  return view.value.customer;
}

describe('the customer of an order (CUS-001)', () => {
  it('is new when the store does not know the email', async () => {
    const bed = customerTestbed();

    expect(await customerOf(bed, { ...CONTACT, email: ' Ada@Example.test' })).toMatchObject({
      email: 'ada@example.test',
      state: 'guest',
      firstName: 'Ada',
      phone: '+49 30 1234',
      locale: 'en',
      consent: { accepted: false, source: null },
    });
    expect(bed.events).toEqual(['created by shopper']);
  });

  it('is the one the store knows by the email, whose details a guest does not replace', async () => {
    const bed = customerTestbed();
    const first = await customerOf(bed, { ...CONTACT, phone: '' });

    const again = await customerOf(bed, { ...CONTACT, firstName: 'Eve', lastName: 'Other' });

    expect(again).toMatchObject({ id: first.id, firstName: 'Ada', phone: '+49 30 1234' });
    expect(again.version).toBe(first.version + 1);
    await customerOf(bed, CONTACT);
    expect(bed.events).toEqual(['created by shopper', 'updated by shopper']);
  });

  it('is the one signed in, whatever email the order names', async () => {
    const bed = customerTestbed();
    const known = await customerOf(bed, CONTACT);

    const other = { ...CONTACT, customerId: known.id, email: 'work@example.test' };

    expect(await customerOf(bed, other)).toMatchObject({ id: known.id, email: CONTACT.email });
  });

  it('agrees to marketing at the checkout, and withdraws nothing by leaving the box', async () => {
    const bed = customerTestbed();
    await customerOf(bed, { ...CONTACT, acceptsMarketing: true });

    expect((await customerOf(bed, CONTACT)).consent).toMatchObject({
      accepted: true,
      source: 'checkout',
    });
  });
});

describe('what a customer’s orders add up to (P4.8.6)', () => {
  const TOTALS = {
    ordersCount: 2,
    totalSpentAmount: 5_250,
    lastOrderAt: new Date('2026-12-22T09:00:00.000Z'),
  };

  it('is kept beside what staff change, whose version stays', async () => {
    const bed = customerTestbed();
    const before = await customerOf(bed, CONTACT);

    await bed.orders.recount(before.id, () => Promise.resolve(TOTALS));

    expect(await customerOf(bed, CONTACT)).toEqual({ ...before, ...TOTALS });
  });

  it('is not counted for a customer who is no longer there', async () => {
    const bed = customerTestbed();
    const nobody = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;

    await bed.orders.recount(nobody, () => Promise.reject(new Error('counted')));
  });
});

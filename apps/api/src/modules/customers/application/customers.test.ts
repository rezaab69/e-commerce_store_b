import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { ADDRESSES_MAX } from '../domain/customer.ts';
import { customerTestbed } from '../test-support/testbed.ts';
import type { CustomerInput } from './customers.ts';

const ADA: CustomerInput = {
  email: 'Ada@Example.test',
  firstName: 'Ada',
  lastName: 'Lovelace',
  phone: '',
  note: '',
  tags: ['vip'],
  acceptsMarketing: false,
};

const HOME = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  company: '',
  address1: '1 Main St',
  address2: '',
  city: 'Berlin',
  regionCode: '',
  postalCode: '10115',
  countryCode: 'DE',
  phone: '',
};

const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;

async function withAda() {
  const bed = customerTestbed();
  const created = await bed.useCases.create(ADA);
  if (!created.ok) throw new Error('Ada was refused');
  return { ...bed, id: created.value.customer.id };
}

describe('customers for staff (CUS-002)', () => {
  it('are created as guests, one per email', async () => {
    const { useCases, id, events } = await withAda();

    const found = await useCases.get(id);
    expect(found).toMatchObject({
      ok: true,
      value: { customer: { email: 'ada@example.test', state: 'guest', version: 1 } },
    });
    expect(await useCases.create({ ...ADA, email: 'ADA@example.test' })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(events).toEqual(['created by context']);
  });

  it('change only from the version that was read', async () => {
    const { useCases, id } = await withAda();

    const changed = await useCases.update(id, 1, { firstName: 'Augusta', acceptsMarketing: true });
    expect(changed).toMatchObject({
      value: {
        kind: 'updated',
        view: {
          customer: {
            firstName: 'Augusta',
            version: 2,
            consent: { accepted: true, source: 'admin' },
          },
        },
      },
    });
    expect(await useCases.update(id, 1, { firstName: 'Ada' })).toMatchObject({
      value: { kind: 'conflict', current: { customer: { version: 2 } } },
    });
    expect(await useCases.update(NOBODY, 1, {})).toMatchObject({ error: { code: 'not_found' } });
  });

  it('cannot take the email of another', async () => {
    const { useCases, id } = await withAda();
    await useCases.create({ ...ADA, email: 'grace@example.test' });

    expect(await useCases.update(id, 1, { email: 'Grace@example.test' })).toMatchObject({
      error: { code: 'conflict' },
    });
  });
});

describe('a customer’s own profile (SFR-009, CUS-003)', () => {
  it('withdraws consent, recorded with its time and source', async () => {
    const { useCases, id, clock, events } = await withAda();
    await useCases.update(id, 1, { acceptsMarketing: true });
    clock.advance(60_000);

    const withdrawn = await useCases.updateProfile(id, { acceptsMarketing: false });

    expect(withdrawn).toMatchObject({
      value: { consent: { accepted: false, source: 'account', changedAt: clock.now() } },
    });
    expect(events.at(-1)).toBe('updated by shopper');
  });
});

describe('addresses', () => {
  it('have one default, which passes on when it is deleted', async () => {
    const { useCases, id, clock } = await withAda();
    const add = async (asDefault: boolean) => {
      clock.advance(1_000);
      const added = await useCases.addAddress(id, HOME, asDefault, 'shopper');
      if (!added.ok) throw new Error('The address was refused');
      return added.value;
    };
    const defaults = async () =>
      (await useCases.addresses(id)).filter(({ isDefault }) => isDefault).map((one) => one.id);

    const first = await add(false);
    const second = await add(false);
    expect(await defaults()).toEqual([first.id]);
    const third = await add(true);
    expect(await defaults()).toEqual([third.id]);
    await useCases.deleteAddress(id, third.id, 'shopper');
    expect(await defaults()).toEqual([first.id]);
    await useCases.updateAddress(id, second.id, { city: 'Bonn' }, true, 'shopper');
    expect(await useCases.addresses(id)).toMatchObject([
      { id: second.id, city: 'Bonn', isDefault: true },
      { id: first.id, city: 'Berlin', isDefault: false },
    ]);
  });

  it('are found only at their own customer', async () => {
    const { useCases, id } = await withAda();
    const grace = await useCases.create({ ...ADA, email: 'grace@example.test' });
    const address = await useCases.addAddress(id, HOME, false, 'context');
    if (!grace.ok || !address.ok) throw new Error('refused');
    const other = grace.value.customer.id;

    const missing = { ok: false, error: { code: 'not_found' } };
    expect(
      await useCases.updateAddress(other, address.value.id, {}, true, 'context'),
    ).toMatchObject(missing);
    expect(await useCases.deleteAddress(other, address.value.id, 'context')).toMatchObject(missing);
    expect(await useCases.addAddress(NOBODY, HOME, false, 'context')).toMatchObject(missing);
  });

  it('are limited in number', async () => {
    const { useCases, id } = await withAda();
    for (let count = 0; count < ADDRESSES_MAX; count += 1) {
      await useCases.addAddress(id, HOME, false, 'context');
    }

    expect(await useCases.addAddress(id, HOME, false, 'context')).toMatchObject({
      error: { code: 'validation_error' },
    });
  });
});

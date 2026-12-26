import { describe, expect, it } from 'vitest';

import { ADDRESSES_MAX } from '../domain/customer.ts';
import { customerTestbed } from '../test-support/testbed.ts';
import type { CustomerExportFilter, CustomerImport } from './customer-transfer.ts';

const EVERYONE: CustomerExportFilter = {
  search: null,
  state: null,
  marketing: null,
  tag: null,
  segmentId: null,
};
const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  company: '',
  address1: 'Unter den Linden 1',
  address2: '',
  city: 'Berlin',
  regionCode: '',
  postalCode: '10117',
  countryCode: 'DE',
  phone: '',
};
const ROW: CustomerImport = {
  email: 'Ada@Example.test',
  firstName: 'Ada',
  tags: ['vip'],
  consent: {
    accepted: true,
    changedAt: new Date('2026-05-31T09:30:00.000Z'),
    source: 'checkout',
  },
  address: ADDRESS,
};

describe('customers from a file (CUS-005)', () => {
  it('are created with their consent as it was given, and written back unchanged', async () => {
    const bed = customerTestbed();
    expect(await bed.transfer.importCustomer(ROW)).toEqual({ ok: true, value: 'created' });

    const [exported] = await bed.transfer.exportPage(EVERYONE, null, 10);
    expect(exported).toMatchObject({
      customer: { email: 'ada@example.test', firstName: 'Ada', consent: ROW.consent },
      address: { ...ADDRESS, isDefault: true },
    });
    expect(await bed.transfer.importCustomer(ROW)).toEqual({ ok: true, value: 'unchanged' });
    expect(bed.told).toEqual(['created', 'subscribed (checkout)']);
  });

  it('change only what the file names', async () => {
    const bed = customerTestbed();
    await bed.transfer.importCustomer(ROW);

    expect(await bed.transfer.importCustomer({ email: ROW.email, note: 'Calls first' })).toEqual({
      ok: true,
      value: 'updated',
    });
    const [exported] = await bed.transfer.exportPage(EVERYONE, null, 10);
    expect(exported?.customer).toMatchObject({
      firstName: 'Ada',
      tags: ['vip'],
      note: 'Calls first',
      version: 2,
    });
  });

  it('are never subscribed again after they withdrew', async () => {
    const bed = customerTestbed();
    await bed.newsletter.execute('ada@example.test', 'en');
    await bed.newsletter.execute('eve@example.test', 'en');
    const store = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Parameters<
      typeof bed.audience.member
    >[0];
    const member = await bed.audience.member(store, 'ada@example.test');
    await bed.preferences.set(store, member?.token ?? '', false);

    await bed.transfer.importCustomer({ email: 'ada@example.test', ...{ consent: ROW.consent! } });

    const subscribed = await bed.transfer.exportPage(
      { ...EVERYONE, marketing: 'subscribed' },
      null,
      10,
    );
    expect(subscribed.map(({ customer }) => customer.email)).toEqual(['eve@example.test']);
  });

  it('get the file’s address as their default, once', async () => {
    const bed = customerTestbed();
    await bed.transfer.importCustomer(ROW);
    const other = { ...ADDRESS, address1: 'Alexanderplatz 2' };
    expect(await bed.transfer.importCustomer({ email: ROW.email, address: other })).toEqual({
      ok: true,
      value: 'updated',
    });
    expect(await bed.transfer.importCustomer({ email: ROW.email, address: ADDRESS })).toEqual({
      ok: true,
      value: 'updated',
    });
    const [exported] = await bed.transfer.exportPage(EVERYONE, null, 10);
    expect(exported?.address?.address1).toBe(ADDRESS.address1);
    expect(await bed.useCases.addresses(exported!.customer.id)).toHaveLength(2);
  });

  it('are taken whole or not at all', async () => {
    const bed = customerTestbed();
    expect(
      await bed.transfer.importCustomer({ ...ROW, address: { ...ADDRESS, postalCode: 'x' } }),
    ).toMatchObject({ ok: false, error: { issues: [{ path: 'postalCode' }] } });
    expect(await bed.transfer.exportPage(EVERYONE, null, 10)).toEqual([]);

    for (let index = 0; index < ADDRESSES_MAX; index += 1) {
      const address1 = `Street ${String(index)}`;
      await bed.transfer.importCustomer({ email: ROW.email, address: { ...ADDRESS, address1 } });
    }
    expect(await bed.transfer.importCustomer({ ...ROW, firstName: 'Changed' })).toMatchObject({
      ok: false,
      error: { issues: [{ code: 'too_many' }] },
    });
    const [exported] = await bed.transfer.exportPage(EVERYONE, null, 10);
    expect(exported?.customer.firstName).toBe('');
  });

  it('are nobody once the segment of the export is gone', async () => {
    const bed = customerTestbed();
    await bed.transfer.importCustomer(ROW);
    const page = await bed.transfer.exportPage(
      { ...EVERYONE, segmentId: '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as never },
      null,
      10,
    );
    expect(page).toEqual([]);
  });
});

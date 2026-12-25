import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ExportedCustomer } from '../../../customers/index.ts';
import {
  CUSTOMER_COLUMNS,
  type CustomerHeader,
  customerHeader,
  customerRecord,
  readCustomerRow,
} from './customer-csv.ts';

const NOW = new Date('2026-12-25T10:00:00.000Z');
const ID = '0193a9c4-1a2b-7c3d-8e4f-00000000000a' as Uuid;

function headerOf(...columns: string[]): CustomerHeader {
  const parsed = customerHeader(columns);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

const read = (header: CustomerHeader, ...fields: string[]) =>
  readCustomerRow(header, { line: 2, fields }, NOW);

const EXPORTED: ExportedCustomer = {
  customer: {
    id: ID,
    email: 'ada@example.test',
    phone: '+98 21 1234',
    firstName: 'Ada',
    lastName: '=Lovelace',
    locale: 'fa',
    state: 'guest',
    consent: {
      accepted: true,
      changedAt: new Date('2026-05-31T09:30:00.000Z'),
      source: 'checkout',
    },
    tags: ['vip', 'wholesale'],
    note: 'Calls first',
    ordersCount: 3,
    totalSpentAmount: 12_550,
    lastOrderAt: null,
    version: 1,
    createdAt: NOW,
    updatedAt: NOW,
  },
  address: {
    id: ID,
    firstName: 'Ada',
    lastName: 'L',
    company: '',
    address1: 'Valiasr 1',
    address2: '',
    city: 'Tehran',
    regionCode: '23',
    postalCode: '1234567890',
    countryCode: 'IR',
    phone: '',
    isDefault: true,
    createdAt: NOW,
  },
};

describe('the customer CSV (CUS-005)', () => {
  it('reads back what it wrote, with the time and source of the consent', () => {
    const record = customerRecord(EXPORTED, 2);
    expect(record).toHaveLength(CUSTOMER_COLUMNS.length);
    expect(record[CUSTOMER_COLUMNS.indexOf('Total Spent')]).toBe('125.50');
    expect(record[CUSTOMER_COLUMNS.indexOf('Last Name')]).toBe("'=Lovelace");

    const address: Record<string, unknown> = { ...EXPORTED.address };
    for (const own of ['id', 'isDefault', 'createdAt']) Reflect.deleteProperty(address, own);
    expect(read(headerOf(...CUSTOMER_COLUMNS), ...record)).toEqual({
      ok: true,
      value: {
        line: 2,
        customer: {
          email: 'ada@example.test',
          firstName: 'Ada',
          lastName: '=Lovelace',
          phone: '+98 21 1234',
          locale: 'fa',
          consent: EXPORTED.customer.consent,
          tags: ['vip', 'wholesale'],
          note: 'Calls first',
          address,
        },
      },
    });
  });

  it('writes a customer without an address or an answer as empty cells', () => {
    const record = customerRecord(
      {
        customer: {
          ...EXPORTED.customer,
          email: null,
          locale: null,
          consent: { accepted: false, changedAt: null, source: null },
        },
        address: null,
      },
      0,
    );
    expect(record.slice(0, 1)).toEqual(['']);
    expect(record.slice(5, 8)).toEqual(['false', '', '']);
    expect(record.slice(10, 20)).toEqual(Array.from({ length: 10 }, () => ''));
  });

  it('leaves out what the file has no column for, and clears what is empty', () => {
    expect(read(headerOf('email', 'First Name'), 'ada@example.test', '')).toMatchObject({
      value: { customer: { email: 'ada@example.test', firstName: '' } },
    });
    const only = read(headerOf('Email'), 'ada@example.test');
    expect(only).toEqual({ ok: true, value: { line: 2, customer: { email: 'ada@example.test' } } });
  });

  it('takes a consent without a time or with an unknown source', () => {
    const header = headerOf('Email', 'Accepts Marketing', 'Marketing Consent Source');
    expect(read(header, 'ada@example.test', 'yes', 'popup')).toMatchObject({
      value: { customer: { consent: { accepted: true, changedAt: null, source: null } } },
    });
    expect(read(header, 'ada@example.test', '', '')).toEqual({
      ok: true,
      value: { line: 2, customer: { email: 'ada@example.test' } },
    });
  });

  it.each([
    ['Email', ''],
    ['Email', 'ada'],
    ['Phone', 'call me'],
    ['Language', 'x_1'],
    ['Tags', 'a, A'],
    ['Tags', 'x'.repeat(41)],
    ['Note', 'x'.repeat(5_001)],
    ['Accepts Marketing', 'maybe'],
    ['Country Code', 'Iran'],
    ['City', 'Tehran'],
  ])('reports a wrong %s: %s', (column, value) => {
    const header = column === 'Email' ? headerOf('Email') : headerOf('Email', column);
    const row = column === 'Email' ? [value] : ['ada@example.test', value];
    const outcome = read(header, ...row);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error[0]).toMatchObject({
        line: 2,
        column: column === 'City' ? 'Country Code' : column,
      });
    }
  });

  it('reports a consent from the future, and a wrong phone of the address', () => {
    const header = headerOf('Email', 'Accepts Marketing', 'Marketing Consent At');
    for (const at of ['2027-01-01T00:00:00Z', 'yesterday']) {
      expect(read(header, 'ada@example.test', 'true', at)).toMatchObject({
        error: [{ column: 'Marketing Consent At' }],
      });
    }
    expect(
      read(headerOf('Email', 'Country Code', 'Address Phone'), 'ada@example.test', 'IR', 'x'),
    ).toMatchObject({ error: [{ column: 'Address Phone' }] });
  });

  it('needs an email column, and knows every column once', () => {
    expect(customerHeader(['Name'])).toMatchObject({ ok: false });
    expect(customerHeader(['First Name'])).toMatchObject({ ok: false });
    expect(customerHeader(['Email', 'email'])).toMatchObject({ ok: false });
  });
});

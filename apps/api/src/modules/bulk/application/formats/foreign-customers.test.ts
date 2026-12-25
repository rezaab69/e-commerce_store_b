import { readFileSync } from 'node:fs';

import { importColumns, type ImportSource } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { CsvReader } from '../../domain/csv.ts';
import { customerHeader, readCustomerRow } from './customer-csv.ts';
import { ForeignCustomers } from './foreign-customers.ts';

const NOW = new Date('2026-12-10T10:00:00.000Z');
const exported = (name: string): string =>
  readFileSync(new URL(`../../test-support/exports/${name}.csv`, import.meta.url), 'utf8');

/** Each customer of the file as the own format reads it, and the remarks about them. */
function read(source: ImportSource, text: string) {
  const reader = new CsvReader();
  const [header, ...rows] = [...reader.push(text), ...reader.end()];
  const customers = new ForeignCustomers(
    importColumns('customer_import', source, header?.fields ?? []),
    source,
  );
  return rows.map((row) => {
    const foreign = customers.read(row);
    const own = customerHeader(foreign.header);
    if (!own.ok) throw new Error(own.error);
    const result = readCustomerRow(own.value, foreign.row, NOW);
    return {
      customer: result.ok ? result.value.customer : null,
      issues: result.ok ? [] : result.error,
      notices: foreign.notices,
    };
  });
}

describe('customers of Shopify (P6.10.1)', () => {
  it('have their names, consent, tags, note and address', () => {
    const [mina] = read('shopify', exported('shopify-customers'));
    expect(mina).toEqual({
      issues: [],
      notices: [],
      customer: {
        email: 'mina@example.com',
        firstName: 'Mina',
        lastName: 'Rao',
        // The only phone the file has is the address's.
        phone: '+16135550100',
        consent: { accepted: true, changedAt: null, source: null },
        tags: ['wholesale', 'vip'],
        note: 'Likes linen',
        address: {
          firstName: 'Mina',
          lastName: 'Rao',
          company: 'Rao Studio',
          address1: '12 King St',
          address2: 'Unit 4',
          city: 'Ottawa',
          regionCode: 'ON',
          postalCode: 'K1A 0B1',
          countryCode: 'CA',
          phone: '+16135550100',
        },
      },
    });
  });

  it('are kept when their address is not complete, with it in the note', () => {
    const [, jo] = read('shopify', exported('shopify-customers'));
    expect(jo?.customer).toMatchObject({
      phone: '+16135550101',
      tags: ['tax exempt'],
      note: 'Address: Ottawa, CA',
    });
    expect(jo?.customer).not.toHaveProperty('address');
    expect(jo?.notices).toEqual([expect.objectContaining({ line: 3, field: 'address1' })]);
  });

  it('need an email, which is how customers are known here', () => {
    expect(read('shopify', exported('shopify-customers'))[2]?.issues).toEqual([
      expect.objectContaining({ line: 4, column: 'Email' }),
    ]);
  });

  it('keep the parts of a customer the platform cannot take as text', () => {
    const [found] = read(
      'shopify',
      `Email,Phone,Tags\na@example.com,ask Ann,"${'x'.repeat(41)}, vip"`,
    );
    expect(found?.customer).toMatchObject({ phone: '', tags: ['vip'], note: 'Phone: ask Ann' });
    expect(found?.notices.map(({ field }) => field)).toEqual(['phone', 'tags']);
  });

  it('are read from the older column names too', () => {
    const [found] = read(
      'shopify',
      'Email,Accepts Marketing,Company,Address1,Address2,City,Province,Province Code,Country,Country Code,Zip\n' +
        "a@example.com,no,,1 Main St,,Springfield,Illinois,IL,United States,US,'62701",
    );
    expect(found?.customer?.address).toMatchObject({ regionCode: 'IL', postalCode: '62701' });
    expect(found?.customer?.consent?.accepted).toBe(false);
  });
});

describe('customers of WooCommerce (P6.10.1)', () => {
  it('have their names parted; nothing is said of consent, which the report does not have', () => {
    const [ali, sara] = read('woocommerce', exported('woocommerce-customers'));
    expect(ali?.customer).toEqual({
      email: 'ali@example.com',
      firstName: 'علی رضا',
      lastName: 'کریمی',
      phone: '09123456789',
      // The report has no street.
      note: 'Customer since: 2025-02-01\nAddress: تهران, THR, 1193612345, IR',
    });
    expect(sara?.customer).toEqual({
      email: 'sara@example.com',
      firstName: 'Sara',
      phone: '',
    });
    expect(sara?.notices).toEqual([]);
  });

  it('have their billing address from an export plugin, with the codes of its regions read', () => {
    const [found, turkish] = read(
      'woocommerce',
      'billing_first_name,billing_last_name,billing_email,billing_address_1,billing_city,billing_state,billing_postcode,billing_country\n' +
        'Sara,Karimi,s@example.com,Valiasr 12,Tehran,THR,,IR\n' +
        'Ece,Demir,e@example.com,Bagdat 1,Kadikoy,TR34,34710,TR',
    );
    expect(found?.customer?.address).toMatchObject({ regionCode: '23', countryCode: 'IR' });
    expect(turkish?.customer?.address).toMatchObject({ regionCode: '34' });
  });
});

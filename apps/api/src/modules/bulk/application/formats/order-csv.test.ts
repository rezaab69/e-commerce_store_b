import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ExportedOrder } from '../../../orders/index.ts';
import { ORDER_COLUMNS, orderRecords } from './order-csv.ts';

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  company: '',
  address1: 'Hauptstraße 1',
  address2: '',
  city: 'Berlin',
  regionCode: '',
  postalCode: '10115',
  countryCode: 'DE',
};

function lineOf(title: string, quantity: number) {
  return {
    id: '0193a9c4-1a2b-7c3d-8e4f-000000000011' as Uuid,
    title,
    variantTitle: '',
    sku: null,
    quantity,
    unitPrice: 1_050,
    discount: 0,
    tax: 0,
    total: 1_050 * quantity,
    fulfilled: 0,
    refunded: 0,
  };
}

const WHOLE = {
  order: {
    name: '#1001',
    placedAt: new Date('2026-12-01T10:00:00.000Z'),
    email: 'ada@example.com',
    phone: '+49 1',
    status: 'open',
    financialStatus: 'paid',
    fulfillmentStatus: 'unfulfilled',
    currencyCode: 'EUR',
    amounts: { subtotal: 3_150, discountTotal: 0, shippingTotal: 490, taxTotal: 0, total: 3_640 },
    refunded: 0,
    payment: { provider: 'manual', name: 'Cash', instructions: '' },
    shippingAddress: ADDRESS,
    billingAddress: null,
    note: '=1+1',
    tags: ['vip', 'gift'],
    cancelledAt: null,
    test: false,
  },
  lines: [lineOf('Lamp', 1), lineOf('Mug', 2)],
  shipping: { title: 'Standard' },
  discounts: [],
  // Verified boundary: the record reads what is above.
} as unknown as ExportedOrder;

describe('the order CSV (ORD-007; P6.7.2)', () => {
  const rows = orderRecords(WHOLE, 2).map((record) =>
    Object.fromEntries(ORDER_COLUMNS.map((column, index) => [column, record[index]])),
  );

  it('has a row for each item, with what belongs to the order on the first alone', () => {
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      Order: '#1001',
      'Placed At': '2026-12-01T10:00:00.000Z',
      Total: '36.40',
      'Shipping Name': 'Ada Lovelace',
      'Billing City': 'Berlin',
      Tags: 'vip, gift',
      Item: 'Lamp',
      'Item Quantity': '1',
    });
    expect(rows[1]).toMatchObject({
      Order: '#1001',
      Total: '',
      Email: '',
      Item: 'Mug',
      'Item Quantity': '2',
      'Item Total': '21.00',
    });
  });

  it('writes nothing a spreadsheet would run, and as many cells as there are columns', () => {
    expect(rows[0]).toMatchObject({ Note: "'=1+1", Phone: "'+49 1" });
    for (const record of orderRecords(WHOLE, 2)) expect(record).toHaveLength(ORDER_COLUMNS.length);
  });
});

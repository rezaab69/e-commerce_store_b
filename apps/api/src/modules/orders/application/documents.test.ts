import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { PrintedDocument } from '../../../runtime/pdf/pdf.ts';
import { orderTestbed, STAFF } from '../test-support/testbed.ts';
import {
  type DocumentDependencies,
  type InvoiceRecord,
  OrderDocuments,
  type Seller,
} from './documents.ts';

const STORE = '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid;
const NOBODY = '0193a9c4-1a2b-7c3d-8e4f-0000000000ff' as Uuid;

const SELLER: Seller = {
  name: 'Lamps',
  legalName: 'Lamps & Co GmbH',
  contactEmail: 'shop@example.test',
  address: { line1: 'Marktplatz 1', line2: '', city: 'Hamburg', region: '', postalCode: '20095' },
  countryCode: 'DE',
  taxId: 'DE123',
  locale: 'en',
  timeZone: 'UTC',
};

type Settings = Awaited<ReturnType<DocumentDependencies['settings']>>;

function setup(seller: Partial<Seller> = {}) {
  const bed = orderTestbed();
  const printed: PrintedDocument[] = [];
  const issued: InvoiceRecord[] = [];
  const settings: { -readonly [K in keyof Settings]: Settings[K] } = {
    numbering: 'order',
    prefix: '',
    footer: '',
  };
  let number = 0;
  const documents = new OrderDocuments({
    clock: bed.clock,
    ids: { next: () => NOBODY },
    orders: () => bed.repository,
    invoices: () => ({
      ofOrder: (orderId) =>
        Promise.resolve(issued.find((each) => each.orderId === orderId) ?? null),
      insert: (invoice) => {
        issued.push(invoice);
        return Promise.resolve();
      },
    }),
    numbers: { nextInvoice: () => Promise.resolve((number += 1)) },
    settings: () => Promise.resolve(settings),
    sellerOf: () => Promise.resolve({ ...SELLER, ...seller }),
    pdf: {
      render: (document) => {
        printed.push(document);
        return Promise.resolve(new Uint8Array([1]));
      },
    },
  });
  const make = async (orderId: Uuid, type: 'invoice' | 'packing_slip' = 'invoice') => {
    const made = await documents.make(STORE, orderId, type);
    if (!made.ok) throw new Error(made.error.message);
    const document = printed.at(-1);
    if (document === undefined) throw new Error('Nothing was printed');
    return { ...made.value, document };
  };
  return { bed, documents, make, settings, issued };
}

const texts = (document: PrintedDocument) =>
  document.table.rows.map((row) => row.map(({ text }) => text));

describe('the invoice of an order (ORD-006; P6.7.1)', () => {
  it('says who sold what to whom, and what it came to', async () => {
    const { bed, make } = setup();
    const { id } = await bed.place(bed.draft(), { paid: true });
    const { document, filename } = await make(id);

    expect(filename).toBe('invoice-1001.pdf');
    expect(document).toMatchObject({ title: 'Invoice', direction: 'ltr', issuer: 'Lamps' });
    expect(document.facts[0]).toEqual({ label: 'Invoice number', value: '#1001' });
    expect(document.parties[0]?.lines).toEqual([
      'Lamps & Co GmbH',
      'Marktplatz 1',
      '20095 Hamburg',
      'Germany',
      'Tax number: DE123',
      'shop@example.test',
    ]);
    expect(document.parties[1]?.lines).toContain('Ada Lovelace');
    expect(texts(document)).toEqual([
      ['Lamp', '1', '€20.00', '€20.00'],
      ['Mug', '1', '€10.00', '€10.00'],
    ]);
    expect(document.totals.map(({ label, amount }) => `${label} ${amount}`)).toEqual([
      'Subtotal €30.00',
      'Discount -€3.00',
      'Shipping €5.00',
      'MwSt €6.08',
      'Total €38.08',
    ]);
  });

  it('keeps the number and the date it got the first time', async () => {
    const { bed, issued, make, settings } = setup();
    settings.numbering = 'own';
    settings.prefix = 'F-';
    const first = await bed.place(bed.draft());
    const { document } = await make(first.id);
    expect(document.facts[0]?.value).toBe('F-1');
    const { createdAt } = document;

    bed.clock.advance(86_400_000);
    settings.prefix = 'G-';
    const again = await make(first.id);
    expect(again.document.facts[0]?.value).toBe('F-1');
    expect(again.document.createdAt).toEqual(createdAt);
    expect(issued).toHaveLength(1);
  });

  it('is in the language of the store, in the direction it is read', async () => {
    const { bed, make } = setup({ locale: 'fa-IR', timeZone: 'Asia/Tehran' });
    const { id } = await bed.place(bed.draft({ test: true }));
    const { document } = await make(id);
    expect(document).toMatchObject({
      direction: 'rtl',
      title: 'فاکتور فروش',
      warning: 'سفارش آزمایشی: پولی جابه‌جا نشده است',
    });
    expect(texts(document)[0]?.[1]).toBe('۱');
    expect(document.pageLabel(1, 2)).toBe('صفحهٔ ۱ از ۲');
  });

  it('needs an order', async () => {
    const { documents } = setup();
    expect(await documents.make(STORE, NOBODY, 'invoice')).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('the packing slip of an order', () => {
  it('lists what is still to be sent, without its price', async () => {
    const { bed, issued, make } = setup();
    const { id } = await bed.place(bed.draft(), { paid: true });
    const lamp = bed.stored[0]?.lines[0]?.id ?? NOBODY;
    const all = await make(id, 'packing_slip');
    expect(all.filename).toBe('packing-slip-1001.pdf');
    expect(texts(all.document)).toEqual([
      ['Lamp', '', '1'],
      ['Mug', '', '1'],
    ]);
    expect(all.document.totals).toEqual([]);
    expect(issued).toEqual([]);

    const sent = await bed.sending.fulfill(
      id,
      {
        lines: [{ lineId: lamp, quantity: 1 }],
        trackingCompany: '',
        trackingNumber: '',
        trackingUrl: '',
      },
      STAFF,
    );
    expect(sent.ok).toBe(true);
    expect(texts((await make(id, 'packing_slip')).document)).toEqual([['Mug', '', '1']]);
  });

  it('tells where it is collected', async () => {
    const { bed, make } = setup();
    const { id } = await bed.place(
      bed.draft({ delivery: { method: 'pickup', instructions: 'Shop\nEvery day' } }),
    );
    const { document } = await make(id, 'packing_slip');
    expect(document.parties.at(-1)).toEqual({ title: 'To collect', lines: ['Shop', 'Every day'] });
  });
});

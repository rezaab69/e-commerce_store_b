import { describe, expect, it } from 'vitest';

import { billingTestbed } from '../test-support/billing-testbed.ts';
import type { InvoiceRecord } from './billing-ports.ts';
import { invoiceDocumentOf } from './invoice-document.ts';

async function anInvoice(): Promise<InvoiceRecord> {
  const { billing, credit, invoices, plans, storeId } = billingTestbed({ taxPercent: '10' });
  credit.push({ amount: 60_000, reason: 'support' });
  await billing.updateDetails(storeId, 1, { address: 'Valiasr 12\nTehran', taxId: '4411' });
  await billing.choose(storeId, { planId: plans.growth.id, interval: 'month' });
  const [invoice] = invoices;
  if (invoice === undefined) throw new Error('There is no invoice');
  return invoice;
}

describe('the platform’s invoice as a document (BIL-004)', () => {
  it('names both sides, the period, the tax and what is left to pay', async () => {
    const printed = invoiceDocumentOf(await anInvoice(), 'en');

    expect(printed).toMatchObject({
      title: 'Invoice',
      issuer: 'StoreBuilder',
      direction: 'ltr',
      warning: null,
    });
    expect(printed.facts).toEqual([
      { label: 'Invoice number', value: 'SB-2027-000001' },
      { label: 'Date', value: 'January 1, 2027' },
      { label: 'Due', value: 'January 15, 2027' },
    ]);
    expect(printed.parties[1]).toEqual({
      title: 'Bill to',
      lines: ['Northwind', 'Valiasr 12', 'Tehran', 'Iran', 'Tax number: 4411', 'ada@example.com'],
    });
    expect(printed.table.rows[0]?.[0]).toEqual({
      text: 'growth plan, one month',
      details: ['January 15, 2027 to February 15, 2027'],
    });
    expect(printed.totals.map(({ label }) => label)).toEqual([
      'Subtotal',
      'Tax (10%)',
      'Total',
      'Credit used',
      'To pay',
    ]);
    // 6,000 and a tenth of it, less 600.
    expect(printed.totals.at(-1)?.amount).toMatch(/6,000/);
  });

  it('is a receipt once it is paid, and says when it is withdrawn', async () => {
    const invoice = await anInvoice();
    const receipt = invoiceDocumentOf(
      { ...invoice, status: 'paid', paidAt: new Date('2027-01-02T09:00:00Z') },
      'en',
    );
    expect(receipt.title).toBe('Receipt');
    expect(receipt.facts.at(-1)).toEqual({ label: 'Paid', value: 'January 2, 2027' });
    expect(invoiceDocumentOf({ ...invoice, status: 'void' }, 'en').warning).toMatch(/WITHDRAWN/);
  });

  it('is right-to-left in Persian', async () => {
    const printed = invoiceDocumentOf(await anInvoice(), 'fa');
    expect(printed.direction).toBe('rtl');
    expect(printed.title).toBe('فاکتور فروش');
    expect(printed.table.rows[0]?.[0]?.text).toBe('طرح growth، یک‌ماهه');
  });
});

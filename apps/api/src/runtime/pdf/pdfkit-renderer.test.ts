import { inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type { PrintedDocument } from './pdf.ts';
import { pdfkitRenderer } from './pdfkit-renderer.ts';

const cell = (text: string, ...details: string[]) => ({ text, details });

const INVOICE: PrintedDocument = {
  locale: 'en',
  direction: 'ltr',
  title: 'Invoice',
  issuer: 'Lamps & Co',
  warning: null,
  facts: [
    { label: 'Invoice number', value: 'INV-7' },
    { label: 'Date', value: '20 December 2026' },
  ],
  parties: [{ title: 'Bill to', lines: ['Ada Lovelace', 'Hauptstraße 1', 'Berlin'] }],
  table: {
    columns: [
      { label: 'Item', align: 'start', share: 5 },
      { label: 'Quantity', align: 'end', share: 1 },
      { label: 'Total', align: 'end', share: 2 },
    ],
    rows: [[cell('Lamp', 'Blue', 'SKU L-1'), cell('2'), cell('€ 40.00')]],
  },
  totals: [{ label: 'Total', amount: '€ 40.00', strong: true }],
  notes: [],
  footer: 'Pay within 14 days.',
  pageLabel: (page, pages) => `${String(page)} / ${String(pages)}`,
  createdAt: new Date('2026-12-20T10:00:00.000Z'),
};

const pagesOf = (file: Uint8Array) =>
  Buffer.from(file)
    .toString('latin1')
    .match(/\/Type \/Page\b/g)?.length ?? 0;

/** The compressed parts of a file, which hold what is drawn. */
function streamsOf(file: Uint8Array): string {
  const bytes = Buffer.from(file);
  const text = bytes.toString('latin1');
  return [...text.matchAll(/stream\n/g)]
    .map(({ index }) => {
      const start = index + 'stream\n'.length;
      try {
        return inflateSync(bytes.subarray(start)).toString('latin1');
      } catch {
        return '';
      }
    })
    .join('\n');
}

describe('documents as PDF files (ORD-006)', () => {
  it('are of one page when they fit, in fonts of their own', async () => {
    const file = await pdfkitRenderer.render(INVOICE);
    expect(Buffer.from(file.subarray(0, 5)).toString()).toBe('%PDF-');
    expect(pagesOf(file)).toBe(1);
    const text = Buffer.from(file).toString('latin1');
    expect(text).toContain('/FontFile2');
    expect(text).not.toContain('Helvetica');
    expect(text).toContain('/Lang (en)');
    expect(streamsOf(file)).toContain('BT');
  });

  // Measuring every word of a long document takes a while, and longer with coverage.
  it('go on over as many pages as their items need', { timeout: 60_000 }, async () => {
    const rows = Array.from({ length: 100 }, (_, index) => [
      cell(`Lamp ${String(index)}`, 'Blue'),
      cell('1'),
      cell('€ 20.00'),
    ]);
    const file = await pdfkitRenderer.render({
      ...INVOICE,
      table: { ...INVOICE.table, rows },
      footer: 'Terms. '.repeat(2_000),
    });
    expect(pagesOf(file)).toBeGreaterThan(4);
  });

  it('are made in any direction, and of letters no font has', async () => {
    const file = await pdfkitRenderer.render({
      ...INVOICE,
      locale: 'fa',
      direction: 'rtl',
      title: 'فاکتور فروش',
      warning: 'سفارش آزمایشی',
      notes: [{ title: 'یادداشت', lines: ['زنگ در خراب است (در بزنید)', '灯 🎁', ''] }],
    });
    expect(pagesOf(file)).toBe(1);
  });
});

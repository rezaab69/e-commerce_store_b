// The platform's invoices on paper (BIL-004): an invoice until it is paid, then the receipt. What
// is on it is what the invoice kept of both sides on the day it was made.
import { type CurrencyCode, money } from '@sb/core';
import { countryOptions, createFormatters, documentMessages, textDirection } from '@sb/i18n';
import { negateMoney } from '@sb/pricing';
import { IntlMessageFormat } from 'intl-messageformat';

import type { PrintedDocument } from '../../../runtime/pdf/pdf.ts';
import type { InvoiceParty, InvoiceRecord } from './billing-ports.ts';
import { invoiceName } from './subscription-billing.ts';

export function invoiceDocumentOf(invoice: InvoiceRecord, locale: string): PrintedDocument {
  const t = documentMessages(locale);
  const formatters = createFormatters({ locale, timeZone: 'UTC' });
  const text = (message: string, values: Readonly<Record<string, string | number>>): string =>
    String(new IntlMessageFormat(message, locale).format({ ...values }));
  // Verified boundary: plans are in the platform's currencies.
  const currency = invoice.currencyCode as CurrencyCode;
  const amount = (value: number): string => formatters.money(money(value, currency));
  const date = (value: Date): string => formatters.date(value, 'long');
  const countries = countryOptions(locale);

  const party = (title: string, { address, countryCode, email, name, taxId }: InvoiceParty) => ({
    title,
    lines: [
      name,
      ...address.split('\n').map((line) => line.trim()),
      countries.find(({ value }) => value === countryCode)?.label ?? countryCode,
      taxId === '' ? '' : text(t.taxId, { taxId }),
      email,
    ].filter((line) => line !== ''),
  });
  const { creditAmount, dueAmount, interval, kind, paidAt, planName, status, taxPercent } = invoice;
  const item = kind === 'upgrade' ? t.planUpgrade : interval === 'month' ? t.planMonth : t.planYear;

  return {
    locale,
    direction: textDirection(locale),
    title: status === 'paid' ? t.receipt : t.invoice,
    issuer: invoice.seller.name,
    warning: status === 'void' ? t.void : null,
    facts: [
      { label: t.invoiceNumber, value: invoiceName(invoice) },
      { label: t.invoiceDate, value: date(invoice.issuedAt) },
      ...(status === 'open' ? [{ label: t.dueDate, value: date(invoice.dueAt) }] : []),
      ...(paidAt === null ? [] : [{ label: t.paidDate, value: date(paidAt) }]),
    ],
    parties: [party(t.seller, invoice.seller), party(t.billTo, invoice.buyer)],
    table: {
      columns: [
        { label: t.item, align: 'start', share: 9 },
        { label: t.total, align: 'end', share: 3 },
      ],
      rows: [
        [
          {
            text: text(item, { plan: planName }),
            details: [
              text(t.period, {
                start: date(invoice.periodStart),
                end: date(invoice.periodEnd),
              }),
            ],
          },
          { text: amount(invoice.subtotalAmount) },
        ],
      ],
    },
    totals: [
      { label: t.subtotal, amount: amount(invoice.subtotalAmount) },
      ...(taxPercent === null
        ? []
        : [
            {
              label: text(t.taxRate, { percent: taxPercent }),
              amount: amount(invoice.taxAmount),
            },
          ]),
      { label: t.total, amount: amount(invoice.totalAmount), strong: true },
      ...(creditAmount === 0
        ? []
        : [
            {
              label: t.credit,
              amount: formatters.money(negateMoney(money(creditAmount, currency))),
            },
          ]),
      { label: status === 'paid' ? t.paid : t.due, amount: amount(dueAmount), strong: true },
    ],
    notes: [],
    footer: '',
    pageLabel: (page, pages) => text(t.page, { page, pages }),
    createdAt: invoice.issuedAt,
  };
}

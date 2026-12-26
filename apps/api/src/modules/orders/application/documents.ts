// The printed documents of an order (ORD-006; P6.7.1): its invoice, and the slip that goes into the
// parcel, in the store's language. An invoice is numbered and dated once, the first time somebody
// asks for it; what is on it is the order as it is now. In the store's open unit of work.
import {
  type AppError,
  type Clock,
  type CurrencyCode,
  err,
  type IdGenerator,
  money,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';
import { sumMoney } from '@sb/pricing';
import { addressLines, type PostalAddress } from '@sb/core/addresses';
import { countryOptions, createFormatters, documentMessages, textDirection } from '@sb/i18n';
import { IntlMessageFormat } from 'intl-messageformat';

import type { PdfRenderer, PrintedCell, PrintedDocument } from '../../../runtime/pdf/pdf.ts';
import { ORDER_NOT_FOUND } from './changes.ts';
import type { OrderAddress, OrderRepository, WholeOrder } from './ports.ts';

export interface InvoiceRecord {
  readonly id: Uuid;
  readonly orderId: Uuid;
  /** `null` where invoices go by the number of their order. */
  readonly number: number | null;
  readonly name: string;
  readonly issuedAt: Date;
}

export interface InvoiceRepository {
  ofOrder(orderId: Uuid): Promise<InvoiceRecord | null>;
  insert(invoice: InvoiceRecord): Promise<void>;
}

/** Who sells, and how its documents look. */
export interface Seller {
  readonly name: string;
  readonly legalName: string;
  readonly contactEmail: string;
  readonly countryCode: string;
  /** As Settings → General asks for it: the region in the merchant's words. */
  readonly address: {
    readonly line1: string;
    readonly line2: string;
    readonly city: string;
    readonly region: string;
    readonly postalCode: string;
  };
  readonly taxId: string;
  readonly locale: string;
  readonly timeZone: string;
}

export interface DocumentDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly orders: () => Pick<OrderRepository, 'find'>;
  readonly invoices: () => InvoiceRepository;
  readonly numbers: { nextInvoice(): Promise<number> };
  readonly settings: () => Promise<{
    readonly numbering: 'order' | 'own';
    readonly prefix: string;
    readonly footer: string;
  }>;
  readonly sellerOf: (storeId: Uuid) => Promise<Seller>;
  readonly pdf: PdfRenderer;
}

export type DocumentType = 'invoice' | 'packing_slip';

export interface OrderFile {
  readonly filename: string;
  readonly content: Uint8Array;
}

export class OrderDocuments {
  readonly #deps: DocumentDependencies;

  constructor(deps: DocumentDependencies) {
    this.#deps = deps;
  }

  async make(
    storeId: Uuid,
    orderId: Uuid,
    type: DocumentType,
  ): Promise<Result<OrderFile, AppError>> {
    const { clock, orders, pdf, sellerOf, settings } = this.#deps;
    // Locked for an invoice: two who ask at once get the same number.
    const whole = await orders().find(orderId, { lock: type === 'invoice' });
    if (whole === null) return err(ORDER_NOT_FOUND);
    const seller = await sellerOf(storeId);
    if (type === 'packing_slip') {
      const content = await pdf.render(packingSlipOf(whole, seller, clock.now()));
      return ok({ filename: filenameOf('packing-slip', whole.order.name), content });
    }
    const invoice = await this.#invoiceOf(whole);
    const { footer } = await settings();
    const content = await pdf.render(invoiceOf(whole, seller, invoice, footer));
    return ok({ filename: filenameOf('invoice', invoice.name), content });
  }

  async #invoiceOf({ order }: WholeOrder): Promise<InvoiceRecord> {
    const { clock, ids, invoices, numbers, settings } = this.#deps;
    const issued = await invoices().ofOrder(order.id);
    if (issued !== null) return issued;
    const { numbering, prefix } = await settings();
    const number = numbering === 'own' ? await numbers.nextInvoice() : null;
    const invoice: InvoiceRecord = {
      id: ids.next(),
      orderId: order.id,
      number,
      name: number === null ? order.name : `${prefix}${String(number)}`,
      issuedAt: clock.now(),
    };
    await invoices().insert(invoice);
    return invoice;
  }
}

/** Letters and digits of any script: the name reaches a file system. */
function filenameOf(kind: string, name: string): string {
  const safe = name.replaceAll(/[^\p{L}\p{N}_-]+/gu, '-').replaceAll(/^-+|-+$/g, '');
  return `${kind}${safe === '' ? '' : `-${safe}`}.pdf`;
}

/** The words and figures of a document, as its store writes them. */
class Pen {
  readonly t: ReturnType<typeof documentMessages>;
  readonly locale: string;
  readonly #formatters: ReturnType<typeof createFormatters>;
  readonly #currency: CurrencyCode;

  constructor({ locale, timeZone }: Seller, currencyCode: string) {
    this.t = documentMessages(locale);
    this.locale = locale;
    this.#formatters = createFormatters({ locale, timeZone });
    // Verified boundary: an order is stored in one of the platform's currencies.
    this.#currency = currencyCode as CurrencyCode;
  }

  text(message: string, values: Readonly<Record<string, string | number>>): string {
    return String(new IntlMessageFormat(message, this.locale).format({ ...values }));
  }

  money(amount: number): string {
    return this.#formatters.money(money(amount, this.#currency));
  }

  sum(amounts: readonly number[]): string {
    const all = amounts.map((amount) => money(amount, this.#currency));
    return this.#formatters.money(sumMoney(this.#currency, all));
  }

  number(value: number): string {
    return this.#formatters.number(value);
  }

  date(value: Date): string {
    return this.#formatters.date(value, 'long');
  }

  address(address: PostalAddress & { readonly name?: string }): readonly string[] {
    const country = countryOptions(this.locale).find(({ value }) => value === address.countryCode);
    return [...addressLines(address, this.locale), country?.label ?? address.countryCode].filter(
      (line) => line !== '',
    );
  }

  seller({ address, countryCode }: Seller): readonly string[] {
    const { city, line1, line2, postalCode, region } = address;
    if (line1 === '' && city === '') return [];
    const lines = this.address({
      address1: line1,
      address2: line2,
      city,
      postalCode,
      regionCode: '',
      countryCode,
    });
    return region === '' ? lines : [...lines.slice(0, -1), region, ...lines.slice(-1)];
  }

  person(address: OrderAddress): readonly string[] {
    return this.address({ ...address, name: `${address.firstName} ${address.lastName}`.trim() });
  }
}

function base({ order }: WholeOrder, seller: Seller, pen: Pen) {
  return {
    locale: seller.locale,
    direction: textDirection(seller.locale),
    issuer: seller.name,
    warning: order.test ? pen.t.test : null,
    pageLabel: (page: number, pages: number) => pen.text(pen.t.page, { page, pages }),
  };
}

function itemOf(line: WholeOrder['lines'][number], ...more: readonly string[]): PrintedCell {
  return {
    text: line.title,
    details: [
      line.variantTitle,
      ...line.properties.map(({ name, value }) => `${name}: ${value}`),
      ...more,
    ].filter((detail) => detail !== ''),
  };
}

function invoiceOf(
  whole: WholeOrder,
  seller: Seller,
  invoice: InvoiceRecord,
  footer: string,
): PrintedDocument {
  const { order, lines, shipping, taxes } = whole;
  const pen = new Pen(seller, order.currencyCode);
  const { t } = pen;
  const { amounts } = order;
  const buyer = order.billingAddress ?? order.shippingAddress;
  const byTax = Map.groupBy(taxes, ({ title }) => title);
  return {
    ...base(whole, seller, pen),
    title: t.invoice,
    facts: [
      { label: t.invoiceNumber, value: invoice.name },
      { label: t.invoiceDate, value: pen.date(invoice.issuedAt) },
      { label: t.order, value: order.name },
      ...(order.payment === null ? [] : [{ label: t.payment, value: order.payment.name }]),
    ],
    parties: [
      {
        title: t.seller,
        lines: [
          seller.legalName === '' ? seller.name : seller.legalName,
          ...pen.seller(seller),
          ...(seller.taxId === '' ? [] : [pen.text(t.taxId, { taxId: seller.taxId })]),
          ...(seller.contactEmail === '' ? [] : [seller.contactEmail]),
        ],
      },
      {
        title: t.billTo,
        lines: [
          ...(buyer === null ? [] : pen.person(buyer)),
          order.email,
          ...(order.phone === '' ? [] : [order.phone]),
        ],
      },
    ],
    table: {
      columns: [
        { label: t.item, align: 'start', share: 6 },
        { label: t.quantity, align: 'end', share: 1.5 },
        { label: t.price, align: 'end', share: 2.5 },
        { label: t.total, align: 'end', share: 2.5 },
      ],
      rows: lines.map((line) => [
        itemOf(line, line.sku ?? ''),
        { text: pen.number(line.quantity) },
        { text: pen.money(line.unitPrice) },
        { text: pen.money(line.subtotal) },
      ]),
    },
    totals: [
      { label: t.subtotal, amount: pen.money(amounts.subtotal) },
      ...(amounts.discountTotal === 0
        ? []
        : [{ label: t.discount, amount: pen.money(-amounts.discountTotal) }]),
      ...(shipping === null ? [] : [{ label: t.shipping, amount: pen.money(shipping.amount) }]),
      ...[...byTax].map(([name, entries]) => ({
        label: pen.text(order.taxesIncluded ? t.taxIncluded : t.tax, { name }),
        amount: pen.sum(entries.map(({ amount }) => amount)),
      })),
      { label: t.total, amount: pen.money(amounts.total), strong: true },
      ...(order.refunded === 0 ? [] : [{ label: t.refunded, amount: pen.money(-order.refunded) }]),
    ],
    notes: [],
    footer,
    createdAt: invoice.issuedAt,
  };
}

/** What there is to pack: units still to be sent, or all of them once everything was. */
function packedOf(lines: WholeOrder['lines']) {
  const shipped = lines
    .filter(({ requiresShipping }) => requiresShipping)
    .map((line) => ({ line, left: line.quantity - line.removed - line.fulfilled }));
  const waiting = shipped.filter(({ left }) => left > 0);
  return waiting.length > 0
    ? waiting
    : shipped.map(({ line }) => ({ line, left: line.quantity - line.removed }));
}

function packingSlipOf(whole: WholeOrder, seller: Seller, now: Date): PrintedDocument {
  const { order, lines, shipping } = whole;
  const pen = new Pen(seller, order.currencyCode);
  const { t } = pen;
  const isPickup = shipping?.method === 'pickup';
  const instructions = (shipping?.instructions ?? '').split('\n').filter((line) => line !== '');
  return {
    ...base(whole, seller, pen),
    title: t.packingSlip,
    facts: [
      { label: t.order, value: order.name },
      { label: t.orderDate, value: pen.date(order.placedAt) },
      ...(shipping === null
        ? []
        : [{ label: isPickup ? t.collectAt : t.deliverBy, value: shipping.title }]),
    ],
    parties: [
      ...(order.shippingAddress === null
        ? []
        : [
            {
              title: t.shipTo,
              lines: [
                ...pen.person(order.shippingAddress),
                ...(order.phone === '' ? [] : [order.phone]),
              ],
            },
          ]),
      ...(instructions.length === 0
        ? []
        : [{ title: isPickup ? t.collectAt : t.deliverBy, lines: instructions }]),
    ],
    table: {
      columns: [
        { label: t.item, align: 'start', share: 6 },
        { label: t.sku, align: 'start', share: 3 },
        { label: t.quantity, align: 'end', share: 1.5 },
      ],
      rows: packedOf(lines).map(({ line, left }) => [
        itemOf(
          line,
          line.fulfilled > 0 && left < line.quantity - line.removed
            ? pen.text(t.sent, { quantity: line.fulfilled })
            : '',
        ),
        { text: line.sku ?? '' },
        { text: pen.number(left) },
      ]),
    },
    totals: [],
    notes: order.note === '' ? [] : [{ title: t.note, lines: order.note.split('\n') }],
    footer: '',
    createdAt: now,
  };
}

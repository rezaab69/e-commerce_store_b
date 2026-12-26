// The text and look of each email (P4.10.2): ICU messages of the shared catalog, in the recipient's
// language, laid out by the runtime's base layout under the store's name, logo and color. The
// values are data, never markup: the layout escapes all of it (security §6.1).
import { type CurrencyCode, money } from '@sb/core';
import { addressLines } from '@sb/core/addresses';
import {
  countryOptions,
  createFormatters,
  type Formatters,
  type Messages,
  MESSAGES,
  SOURCE_LOCALE,
  SUPPORTED_LOCALES,
} from '@sb/i18n';
import { IntlMessageFormat } from 'intl-messageformat';

import {
  type EmailContent,
  type EmailSection,
  renderEmailLayout,
  type RenderedEmail,
} from '../../../runtime/email/layout.ts';
import type { Notification, Shipment } from './notification.ts';
import { NOTIFICATIONS, type NotificationType, type StoreLook } from '../domain/notification.ts';
import { fillTemplate, type TemplateText, type TemplateValues } from '../domain/template.ts';

export interface WrittenEmail extends RenderedEmail {
  readonly subject: string;
  /** The subject the log keeps: it never holds a sign-in code. */
  readonly loggedSubject: string;
}

/** A language's catalog, under the locale its text is laid out and formatted in. */
export interface EmailLanguage {
  readonly locale: string;
  readonly messages: Messages;
}

/** The catalog of `locale`, or the source language's where there is none. */
export function emailLanguage(locale: string): EmailLanguage {
  const known = SUPPORTED_LOCALES.find((candidate) => candidate === locale) ?? SOURCE_LOCALE;
  return { locale: known, messages: MESSAGES[known] };
}

type OrderNotification = Exclude<
  Notification,
  {
    readonly type:
      | 'sign_in_code'
      | 'staff_contact_message'
      | 'abandoned_checkout'
      | 'order_invoice'
      | 'staff_low_stock'
      | 'review_request';
  }
>;
type InvoiceNotification = Extract<Notification, { readonly type: 'order_invoice' }>;
type StockNotification = Extract<Notification, { readonly type: 'staff_low_stock' }>;
type ReviewNotification = Extract<Notification, { readonly type: 'review_request' }>;
type RecoveryNotification = Extract<Notification, { readonly type: 'abandoned_checkout' }>;
type ContactNotification = Extract<Notification, { readonly type: 'staff_contact_message' }>;
type Order = OrderNotification['order'];

class Writer {
  readonly t: Messages['email'];
  readonly locale: string;
  readonly #formatters: Formatters;
  readonly #look: StoreLook;

  constructor(look: StoreLook, { locale, messages }: EmailLanguage) {
    this.t = messages.email;
    this.locale = locale;
    this.#look = look;
    this.#formatters = createFormatters({ locale, timeZone: look.timeZone });
  }

  text(message: string, values: Readonly<Record<string, string | number>> = {}): string {
    const { storeName } = this.#look;
    return String(new IntlMessageFormat(message, this.locale).format({ storeName, ...values }));
  }

  money({ amount, currency }: { readonly amount: number; readonly currency: string }): string {
    // Verified boundary: the contract's money carries one of the platform's currencies.
    return this.#formatters.money(money(amount, currency as CurrencyCode));
  }

  lines(order: Order): EmailSection {
    return {
      kind: 'items',
      title: this.text(this.t.order.items),
      items: order.lines.map(({ title, variantTitle, quantity, properties, total }) => ({
        title,
        details: [
          variantTitle,
          ...properties.map(({ name, value }) => `${name}: ${value}`),
          this.text(this.t.order.quantity, { quantity }),
        ].filter((detail) => detail !== ''),
        amount: this.money(total),
      })),
    };
  }

  totals({ totals, shipping }: Order): EmailSection {
    const words = this.t.order;
    const row = (label: string, value: Order['totals']['total']) => ({
      label: this.text(label),
      amount: this.money(value),
    });
    const taken = (label: string, value: Order['totals']['total']) => ({
      label: this.text(label),
      amount: this.text(words.minus, { amount: this.money(value) }),
    });
    return {
      kind: 'totals',
      rows: [
        row(words.subtotal, totals.subtotal),
        ...(totals.discountTotal.amount > 0 ? [taken(words.discount, totals.discountTotal)] : []),
        ...(shipping === null ? [] : [row(words.shipping, totals.shippingTotal)]),
        ...(totals.taxTotal.amount > 0
          ? [row(totals.taxesIncluded ? words.taxIncluded : words.tax, totals.taxTotal)]
          : []),
        { ...row(words.total, totals.total), strong: true },
        ...(totals.refunded.amount > 0 ? [taken(words.refunded, totals.refunded)] : []),
      ],
    };
  }

  address({ shippingAddress: address }: Order): EmailSection[] {
    if (address === null) return [];
    const country = countryOptions(this.locale).find(({ value }) => value === address.countryCode);
    const lines = [
      ...addressLines(
        { ...address, name: `${address.firstName} ${address.lastName}`.trim() },
        this.locale,
      ),
      country?.label ?? address.countryCode,
    ];
    return [{ kind: 'lines', title: this.text(this.t.order.shippingAddress), lines }];
  }

  /** Where and when to collect the order, or how it is brought (FUL-004). */
  delivery({ shipping }: Order): EmailSection[] {
    if (shipping === null || shipping.instructions.trim() === '') return [];
    return [
      {
        kind: 'lines',
        title: shipping.title,
        lines: shipping.instructions.split('\n').filter((line) => line.trim() !== ''),
      },
    ];
  }

  priced(lines: RecoveryNotification['lines'], title: string): EmailSection {
    return {
      kind: 'items',
      title,
      items: lines.map(({ title: name, variantTitle, quantity, total }) => ({
        title: name,
        details: [variantTitle, this.text(this.t.order.quantity, { quantity })].filter(
          (detail) => detail !== '',
        ),
        amount: this.money(total),
      })),
    };
  }

  /** How to pay an order that is not paid yet, such as the account of a bank transfer. */
  payment({ payment, financialStatus }: Order): EmailSection[] {
    if (payment === null || financialStatus !== 'pending') return [];
    return [
      {
        kind: 'lines',
        title: this.text(this.t.order.payment, { method: payment.name }),
        lines: payment.instructions.split('\n').filter((line) => line.trim() !== ''),
      },
    ];
  }

  shipment({ lines, trackingCompany, trackingNumber }: Shipment): EmailSection[] {
    const words = this.t.order;
    const tracking = [trackingCompany, trackingNumber].filter((part) => part !== '');
    return [
      ...(tracking.length === 0
        ? []
        : [{ kind: 'lines' as const, title: this.text(words.tracking), lines: tracking }]),
      {
        kind: 'lines',
        title: this.text(words.shipment),
        lines: lines.map(({ title, variantTitle, quantity }) =>
          [title, variantTitle, this.text(words.quantity, { quantity })]
            .filter((part) => part !== '')
            .join(' · '),
        ),
      },
    ];
  }
}

type Body = Pick<
  EmailContent,
  'title' | 'paragraphs' | 'action' | 'code' | 'sections' | 'footer' | 'unsubscribe'
>;
type Written = Body & {
  readonly subject: string;
  readonly loggedSubject?: string;
  /** Said only when it is so, whoever wrote the words above it. */
  readonly notes?: readonly string[];
};

/** Only a web address becomes a link, whatever staff wrote. */
function trackingUrlOf({ trackingUrl }: Shipment): string | null {
  if (!URL.canParse(trackingUrl)) return null;
  const { protocol, href } = new URL(trackingUrl);
  return protocol === 'https:' || protocol === 'http:' ? href : null;
}

/** Money that was received and not given back yet. */
const holdsMoney = ({ financialStatus }: Order): boolean =>
  financialStatus === 'paid' || financialStatus === 'partially_refunded';

function customerOf({ shippingAddress, billingAddress, email }: Order): string {
  const address = billingAddress ?? shippingAddress;
  const name = address === null ? '' : `${address.firstName} ${address.lastName}`.trim();
  return name === '' ? email : name;
}

function aboutOrder(writer: Writer, notification: OrderNotification): Written {
  const { t } = writer;
  const { order, url } = notification;
  const { name } = order;
  const action = { label: writer.text(t.order.view), url };
  const footer = writer.text(t.order.footer);
  switch (notification.type) {
    case 'order_confirmation': {
      const words = t.orderConfirmation;
      return {
        subject: writer.text(words.subject, { name }),
        title: writer.text(words.title),
        paragraphs: [
          writer.text(order.shipping === null ? words.bodyNoShipping : words.body, { name }),
        ],
        action,
        sections: [
          ...writer.payment(order),
          ...writer.delivery(order),
          writer.lines(order),
          writer.totals(order),
          ...(order.shipping?.method === 'pickup' ? [] : writer.address(order)),
        ],
        footer,
      };
    }
    case 'shipping_confirmation':
    case 'shipping_update': {
      const { shipment } = notification;
      const words =
        notification.type === 'shipping_update' ? t.shippingUpdate : t.shippingConfirmation;
      const values = { name, complete: order.fulfillmentStatus === 'fulfilled' ? 'yes' : 'no' };
      const tracking = trackingUrlOf(shipment);
      return {
        subject: writer.text(words.subject, values),
        title: writer.text(words.title, values),
        paragraphs: [writer.text(words.body, values)],
        action: tracking === null ? action : { label: writer.text(t.order.track), url: tracking },
        sections: [...writer.shipment(shipment), ...writer.address(order)],
        footer,
      };
    }
    case 'ready_for_pickup': {
      const words = t.readyForPickup;
      return {
        subject: writer.text(words.subject, { name }),
        title: writer.text(words.title),
        paragraphs: [writer.text(words.body, { name })],
        action,
        sections: [...writer.delivery(order), ...writer.shipment(notification.shipment)],
        footer,
      };
    }
    case 'staff_capture_reminder': {
      const words = t.staffCaptureReminder;
      const values = { name, total: writer.money(order.totals.total) };
      return {
        subject: writer.text(words.subject, values),
        title: writer.text(words.title, values),
        paragraphs: [writer.text(words.body, values)],
        action: { label: writer.text(t.staffNewOrder.view), url },
        sections: [writer.totals(order)],
        footer: writer.text(t.staffNewOrder.footer),
      };
    }
    case 'order_cancelled': {
      const words = t.orderCancelled;
      return {
        subject: writer.text(words.subject, { name }),
        title: writer.text(words.title),
        paragraphs: [writer.text(words.body, { name, reason: notification.reason })],
        notes: holdsMoney(order) ? [writer.text(words.refund)] : [],
        action,
        sections: [writer.lines(order), writer.totals(order)],
        footer,
      };
    }
    case 'order_refunded': {
      const words = t.orderRefunded;
      const amount = writer.money(notification.refund.amount);
      return {
        subject: writer.text(words.subject, { name }),
        title: writer.text(words.title, { amount }),
        paragraphs: [writer.text(words.body, { name, amount })],
        notes: notification.refund.method === 'provider' ? [writer.text(words.provider)] : [],
        action,
        sections: [writer.totals(order)],
        footer,
      };
    }
    case 'staff_new_order': {
      const words = t.staffNewOrder;
      const values = {
        name,
        total: writer.money(order.totals.total),
        customer: customerOf(order),
      };
      return {
        subject: writer.text(words.subject, values),
        title: writer.text(words.title, values),
        paragraphs: [writer.text(words.body, values)],
        notes: order.financialStatus === 'pending' ? [writer.text(words.unpaid)] : [],
        action: { label: writer.text(words.view), url },
        sections: [
          writer.lines(order),
          writer.totals(order),
          ...writer.address(order),
          ...(order.note === ''
            ? []
            : [
                {
                  kind: 'lines' as const,
                  title: writer.text(t.order.note),
                  lines: order.note.split('\n'),
                },
              ]),
        ],
        footer: writer.text(words.footer),
      };
    }
  }
}

function signInCode(writer: Writer, code: string): Written {
  const words = writer.t.signInCode;
  return {
    // Where a phone's notification shows it.
    subject: writer.text(words.subject, { code }),
    loggedSubject: writer.text(words.title),
    title: writer.text(words.title),
    paragraphs: [writer.text(words.body), writer.text(words.ignore)],
    code,
    footer: writer.text(words.footer),
  };
}

/** What a shopper wrote with the contact form (CNT-006). An answer goes to the shopper. */
function contactMessage(writer: Writer, { name, email, message }: ContactNotification): Written {
  const words = writer.t.staffContactMessage;
  return {
    subject: writer.text(words.subject, { name }),
    title: writer.text(words.title, { name }),
    paragraphs: [writer.text(words.body, { email })],
    sections: [{ kind: 'lines', title: writer.text(words.message), lines: message.split('\n') }],
    footer: writer.text(words.footer),
  };
}

/** What a shopper left at the checkout (CHK-010). */
function abandonedCheckout(writer: Writer, notification: RecoveryNotification): Written {
  const words = writer.t.abandonedCheckout;
  const { lines, value, discountCode, url, unsubscribeUrl } = notification;
  return {
    subject: writer.text(words.subject),
    title: writer.text(words.title),
    paragraphs: [
      writer.text(words.body),
      ...(discountCode === null ? [] : [writer.text(words.discount, { code: discountCode })]),
    ],
    action: { label: writer.text(words.action), url },
    sections: [
      writer.priced(lines, writer.text(words.items)),
      {
        kind: 'totals',
        rows: [{ label: writer.text(writer.t.order.subtotal), amount: writer.money(value) }],
      },
    ],
    footer: writer.text(words.footer),
    unsubscribe: { label: writer.text(words.unsubscribe), url: unsubscribeUrl },
  };
}

/** What staff prepared, and where its customer pays it (ORD-008). */
function orderInvoice(writer: Writer, notification: InvoiceNotification): Written {
  const words = writer.t.orderInvoice;
  const { name, lines, total, message, url } = notification;
  return {
    subject: writer.text(words.subject, { name }),
    title: writer.text(words.title),
    paragraphs: [writer.text(words.body)],
    // Staff's own words to this customer, whatever the store says to all.
    notes: message.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== ''),
    action: { label: writer.text(words.action), url },
    sections: [
      writer.priced(lines, writer.text(writer.t.order.items)),
      {
        kind: 'totals',
        rows: [
          { label: writer.text(writer.t.order.total), amount: writer.money(total), strong: true },
        ],
      },
    ],
    footer: writer.text(words.footer),
  };
}

/** What is running out (INV-005). */
function lowStock(writer: Writer, { items, count, url }: StockNotification): Written {
  const words = writer.t.staffLowStock;
  return {
    subject: writer.text(words.subject),
    title: writer.text(words.title),
    paragraphs: [writer.text(words.body)],
    notes: count > items.length ? [writer.text(words.more, { count: count - items.length })] : [],
    action: { label: writer.text(words.action), url },
    sections: [
      {
        kind: 'items',
        title: writer.text(words.items),
        items: items.map(({ title, variantTitle, available }) => ({
          title,
          details: variantTitle === '' ? [] : [variantTitle],
          amount: writer.text(words.left, { available }),
        })),
      },
    ],
    footer: writer.text(writer.t.staffNewOrder.footer),
  };
}

/** What they think of what they bought (CAT-011). */
function reviewRequest(writer: Writer, notification: ReviewNotification): Written {
  const words = writer.t.reviewRequest;
  const { orderName: name, products, url, unsubscribeUrl } = notification;
  return {
    subject: writer.text(words.subject),
    title: writer.text(words.title),
    paragraphs: [writer.text(words.body, { name })],
    action: { label: writer.text(words.action), url },
    sections: [{ kind: 'lines', title: writer.text(words.items), lines: products }],
    footer: writer.text(writer.t.abandonedCheckout.footer),
    unsubscribe: {
      label: writer.text(writer.t.abandonedCheckout.unsubscribe),
      url: unsubscribeUrl,
    },
  };
}

function writtenOf(writer: Writer, notification: Notification): Written {
  switch (notification.type) {
    case 'order_invoice':
      return orderInvoice(writer, notification);
    case 'staff_low_stock':
      return lowStock(writer, notification);
    case 'review_request':
      return reviewRequest(writer, notification);
    case 'abandoned_checkout':
      return abandonedCheckout(writer, notification);
    case 'sign_in_code':
      return signInCode(writer, notification.code);
    case 'staff_contact_message':
      return contactMessage(writer, notification);
    case 'order_confirmation':
    case 'order_cancelled':
    case 'order_refunded':
    case 'shipping_confirmation':
    case 'shipping_update':
    case 'staff_new_order':
    case 'staff_capture_reminder':
    case 'ready_for_pickup':
      return aboutOrder(writer, notification);
  }
}

/** What the variables of a template stand for in this email (`TEMPLATE_VARIABLES`). */
function valuesOf(writer: Writer, look: StoreLook, notification: Notification): TemplateValues {
  const store_name = look.storeName;
  switch (notification.type) {
    case 'sign_in_code':
      return { store_name, code: notification.code };
    case 'staff_contact_message':
      return { store_name, sender_name: notification.name, sender_email: notification.email };
    case 'abandoned_checkout':
      return {
        store_name,
        cart_total: writer.money(notification.value),
        discount_code: notification.discountCode ?? '',
      };
    case 'order_invoice':
      return {
        store_name,
        order_name: notification.name,
        order_total: writer.money(notification.total),
      };
    case 'staff_low_stock':
      return { store_name, product_count: String(notification.count) };
    case 'review_request':
      return {
        store_name,
        order_name: notification.orderName,
        customer_name: notification.customerName,
      };
    case 'ready_for_pickup':
    case 'staff_capture_reminder':
    case 'order_confirmation':
    case 'order_cancelled':
    case 'order_refunded':
    case 'shipping_confirmation':
    case 'shipping_update':
    case 'staff_new_order': {
      const { order } = notification;
      return {
        store_name,
        order_name: order.name,
        order_total: writer.money(order.totals.total),
        customer_name: customerOf(order),
        pickup_instructions: order.shipping?.instructions ?? '',
        ...('shipment' in notification
          ? {
              tracking_company: notification.shipment.trackingCompany,
              tracking_number: notification.shipment.trackingNumber,
            }
          : {}),
        ...('refund' in notification
          ? { refund_amount: writer.money(notification.refund.amount) }
          : {}),
      };
    }
  }
}

export function audienceOf(type: NotificationType): 'shopper' | 'staff' {
  return NOTIFICATIONS[type];
}

/** The store's words in the place of the platform's; the log never keeps a sign-in code. */
function inWordsOf(
  template: TemplateText | null,
  written: Written,
  values: TemplateValues,
): Written {
  if (template === null) return written;
  const { subject: loggedSubject } = fillTemplate(template, { ...values, code: '' });
  return { ...written, ...fillTemplate(template, values), loggedSubject };
}

export function writeEmail(
  notification: Notification,
  look: StoreLook,
  language: EmailLanguage,
  {
    test = false,
    template = null,
  }: {
    readonly test?: boolean;
    /** The store's own words. */
    readonly template?: TemplateText | null;
  } = {},
): WrittenEmail {
  const writer = new Writer(look, language);
  const {
    subject,
    loggedSubject,
    notes = [],
    ...body
  } = inWordsOf(
    template,
    writtenOf(writer, notification),
    template === null ? {} : valuesOf(writer, look, notification),
  );
  const { html, text } = renderEmailLayout({
    ...body,
    paragraphs: [...body.paragraphs, ...notes],
    signature: look.footer,
    locale: language.locale,
    linkHint: writer.text(writer.t.layout.linkHint),
    brand: {
      name: look.storeName,
      url: look.url,
      logo: look.logo,
      color: look.color,
      textColor: look.textColor,
    },
  });
  const marked = (value: string) =>
    test ? writer.text(writer.t.test.subject, { subject: value }) : value;
  return { subject: marked(subject), loggedSubject: marked(loggedSubject ?? subject), html, text };
}

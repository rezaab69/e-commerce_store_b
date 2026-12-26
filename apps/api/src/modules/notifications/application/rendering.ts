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
  { readonly type: 'sign_in_code' | 'staff_contact_message' }
>;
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

type Body = Pick<EmailContent, 'title' | 'paragraphs' | 'action' | 'code' | 'sections' | 'footer'>;
type Written = Body & { readonly subject: string; readonly loggedSubject?: string };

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
          writer.lines(order),
          writer.totals(order),
          ...writer.address(order),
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
    case 'order_cancelled': {
      const words = t.orderCancelled;
      return {
        subject: writer.text(words.subject, { name }),
        title: writer.text(words.title),
        paragraphs: [
          writer.text(words.body, { name, reason: notification.reason }),
          ...(holdsMoney(order) ? [writer.text(words.refund)] : []),
        ],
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
        paragraphs: [
          writer.text(words.body, { name, amount }),
          ...(notification.refund.method === 'provider' ? [writer.text(words.provider)] : []),
        ],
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
        paragraphs: [
          writer.text(words.body, values),
          ...(order.financialStatus === 'pending' ? [writer.text(words.unpaid)] : []),
        ],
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

function writtenOf(writer: Writer, notification: Notification): Written {
  switch (notification.type) {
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
      return aboutOrder(writer, notification);
  }
}

export function audienceOf(type: NotificationType): 'shopper' | 'staff' {
  return NOTIFICATIONS[type];
}

export function writeEmail(
  notification: Notification,
  look: StoreLook,
  language: EmailLanguage,
  { test = false }: { readonly test?: boolean } = {},
): WrittenEmail {
  const writer = new Writer(look, language);
  const { subject, loggedSubject, ...body } = writtenOf(writer, notification);
  const { html, text } = renderEmailLayout({
    ...body,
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

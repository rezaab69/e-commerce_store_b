// A made-up order, so that staff see what each email looks like without one (P4.10.5): the preview
// and the test send. Nothing of it is stored, and no such order exists.
import { type CurrencyCode, money } from '@sb/core';

import type { Notification } from './notification.ts';
import type { NotificationType, StoreLook } from '../domain/notification.ts';

const PLACED_AT = '2026-01-15T10:30:00.000Z';

export function sampleNotification(type: NotificationType, look: StoreLook): Notification {
  if (type === 'sign_in_code') return { type, code: '123456' };
  if (type === 'staff_contact_message') {
    return {
      type,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      message: 'Hello!\nDo you ship the blue lamp to London?',
    };
  }
  const inMoney = (amount: number) => money(amount, look.currencyCode as CurrencyCode);
  const shipped = type === 'shipping_confirmation' || type === 'shipping_update';
  const address = {
    firstName: 'Ada',
    lastName: 'Lovelace',
    company: '',
    address1: '12 Example Street',
    address2: '',
    city: 'London',
    regionCode: '',
    postalCode: 'SW1A 1AA',
    countryCode: 'GB',
    phone: '',
  };
  const shipment = {
    shippedAt: PLACED_AT,
    trackingCompany: 'Example Post',
    trackingNumber: 'EX123456789',
    trackingUrl: 'https://example.com/track/EX123456789',
    lines: [{ title: 'Example lamp', variantTitle: 'Blue', quantity: 2 }],
  };
  const about = {
    url: look.url,
    order: {
      name: '#1001',
      placedAt: PLACED_AT,
      status: type === 'order_cancelled' ? ('cancelled' as const) : ('open' as const),
      financialStatus: type === 'order_refunded' ? ('refunded' as const) : ('paid' as const),
      fulfillmentStatus: shipped ? ('fulfilled' as const) : ('unfulfilled' as const),
      test: true,
      email: 'ada@example.com',
      phone: '',
      note: '',
      lines: [
        {
          title: 'Example lamp',
          variantTitle: 'Blue',
          quantity: 2,
          properties: [],
          image: null,
          unitPrice: inMoney(4_500),
          subtotal: inMoney(9_000),
          discount: inMoney(0),
          total: inMoney(9_000),
        },
      ],
      discounts: [],
      shipping: { title: 'Standard', amount: inMoney(1_000) },
      taxes: [],
      totals: {
        subtotal: inMoney(9_000),
        discountTotal: inMoney(0),
        shippingTotal: inMoney(1_000),
        taxTotal: inMoney(0),
        total: inMoney(10_000),
        refunded: inMoney(type === 'order_refunded' ? 10_000 : 0),
        taxesIncluded: false,
      },
      fulfillments: shipped ? [shipment] : [],
      shippingAddress: address,
      billingAddress: address,
      payment: null,
    },
  };
  switch (type) {
    case 'shipping_confirmation':
    case 'shipping_update':
      return { type, ...about, shipment };
    case 'order_cancelled':
      return { type, ...about, reason: 'customer' };
    case 'order_refunded':
      return { type, ...about, refund: { amount: inMoney(10_000), method: 'provider' } };
    case 'order_confirmation':
    case 'staff_new_order':
      return { type, ...about };
  }
}

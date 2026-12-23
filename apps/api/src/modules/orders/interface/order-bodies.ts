// An order as its shopper sees it (API design §10.3): what they bought and paid, as it was placed.
import type { getStorefrontOrder, RouteReplyBody } from '@sb/contracts';
import { type CurrencyCode, money, type Uuid } from '@sb/core';
import { sumMoney } from '@sb/pricing';

import { type MediaView, storefrontImageOf } from '../../media/index.ts';
import type { WholeOrder } from '../application/ports.ts';

type OrderBody = RouteReplyBody<typeof getStorefrontOrder, 200>;

/** `9` for `0.090000`: a fraction as people write a percentage. */
export function percentOf(rate: string): string {
  const [whole = '0', fraction = ''] = rate.split('.');
  const digits = `${whole}${fraction.padEnd(2, '0').slice(0, 2)}`.replace(/^0+(?=\d)/, '');
  const rest = fraction.slice(2).replace(/0+$/, '');
  return rest === '' ? digits : `${digits}.${rest}`;
}

export function orderImageIds({ lines }: WholeOrder): readonly Uuid[] {
  return [...new Set(lines.flatMap(({ imageId }) => imageId ?? []))];
}

export function orderBody(whole: WholeOrder, images: ReadonlyMap<Uuid, MediaView>): OrderBody {
  const { order, lines, shipping, discounts } = whole;
  // Verified boundary: an order is written in its store's currency, which the platform knows.
  const currency = order.currencyCode as CurrencyCode;
  const inMoney = (amount: number) => ({ amount, currency });
  const byRate = Map.groupBy(whole.taxes, ({ title, rate }) => `${title}\n${rate}`);
  return {
    name: order.name,
    placedAt: order.placedAt.toISOString(),
    status: order.status,
    financialStatus: order.financialStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    test: order.test,
    email: order.email,
    phone: order.phone,
    note: order.note,
    lines: lines.map((line) => ({
      title: line.title,
      variantTitle: line.variantTitle,
      quantity: line.quantity,
      properties: line.properties.map(({ name, value }) => ({ name, value })),
      image: storefrontImageOf(line.imageId === null ? null : (images.get(line.imageId) ?? null)),
      unitPrice: inMoney(line.unitPrice),
      subtotal: inMoney(line.subtotal),
      discount: inMoney(line.discount),
      total: inMoney(line.total),
    })),
    discounts: discounts.map(({ code, title, amount }) => ({
      code,
      title,
      amount: inMoney(amount),
    })),
    shipping:
      shipping === null ? null : { title: shipping.title, amount: inMoney(shipping.amount) },
    taxes: [...byRate.values()].flatMap((entries) => {
      const [first] = entries;
      if (first === undefined) return [];
      const total = sumMoney(
        currency,
        entries.map(({ amount }) => money(amount, currency)),
      );
      return [{ title: first.title, rate: percentOf(first.rate), amount: inMoney(total.amount) }];
    }),
    totals: {
      subtotal: inMoney(order.amounts.subtotal),
      discountTotal: inMoney(order.amounts.discountTotal),
      shippingTotal: inMoney(order.amounts.shippingTotal),
      taxTotal: inMoney(order.amounts.taxTotal),
      total: inMoney(order.amounts.total),
      taxesIncluded: order.taxesIncluded,
    },
    shippingAddress: order.shippingAddress === null ? null : { ...order.shippingAddress },
    billingAddress: order.billingAddress === null ? null : { ...order.billingAddress },
    payment:
      order.payment === null
        ? null
        : { name: order.payment.name, instructions: order.payment.instructions },
  };
}

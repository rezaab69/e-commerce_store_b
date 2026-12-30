// An order as its shopper sees it (API design §10.3): what they bought and paid, and what was sent.
// And as its merchant does (§10.2), with who placed it, its payments and what can be done with it.
import type {
  calculateOrderRefund,
  createOrderComment,
  getOrder,
  getStorefrontOrder,
  listOrders,
  listOwnOrders,
  RouteReplyBody,
} from '@sb/contracts';
import { type CurrencyCode, encodeTypeId, ID_PREFIXES, money, type Uuid } from '@sb/core';
import { sumMoney } from '@sb/pricing';

import { type MediaView, storefrontImageOf } from '../../media/index.ts';
import type { OrderView } from '../application/changes.ts';
import type { RefundPreview } from '../application/refunding.ts';
import type {
  ListedOrder,
  OrderRecord,
  OrderTaxRecord,
  TimelineEntry,
  WholeOrder,
} from '../application/ports.ts';
import { afterSaleActionsOf, fulfillableOf } from '../domain/after-sale.ts';

type StorefrontOrderBody = RouteReplyBody<typeof getStorefrontOrder, 200>;
export type OrderBody = RouteReplyBody<typeof getOrder, 200>;
type OrderSummaryBody = RouteReplyBody<typeof listOrders, 200>['data'][number];
type OwnOrderBody = RouteReplyBody<typeof listOwnOrders, 200>['data'][number];
export type RefundPreviewBody = RouteReplyBody<typeof calculateOrderRefund, 200>;
export type OrderEventBody = RouteReplyBody<typeof createOrderComment, 201>;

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

/** Verified boundary: an order is written in its store's currency, which the platform knows. */
const currencyOf = ({ currencyCode }: OrderRecord) => currencyCode as CurrencyCode;

/** Each rate once, with what it came to (TAX-003). */
function taxesByRate(taxes: readonly OrderTaxRecord[], currency: CurrencyCode) {
  return [...Map.groupBy(taxes, ({ title, rate }) => `${title}\n${rate}`).values()].flatMap(
    (entries) => {
      const [first] = entries;
      if (first === undefined) return [];
      const { amount } = sumMoney(
        currency,
        entries.map((entry) => money(entry.amount, currency)),
      );
      return [{ title: first.title, rate: percentOf(first.rate), amount: { amount, currency } }];
    },
  );
}

export function storefrontOrderBody(
  whole: WholeOrder,
  images: ReadonlyMap<Uuid, MediaView>,
): StorefrontOrderBody {
  const { order, lines, shipping, discounts } = whole;
  const currency = currencyOf(order);
  const inMoney = (amount: number) => ({ amount, currency });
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
      variantId: encodeTypeId(ID_PREFIXES.variant, line.variantId),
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
      shipping === null
        ? null
        : {
            title: shipping.title,
            amount: inMoney(shipping.amount),
            method: shipping.method,
            instructions: shipping.instructions,
          },
    taxes: taxesByRate(whole.taxes, currency),
    totals: {
      subtotal: inMoney(order.amounts.subtotal),
      discountTotal: inMoney(order.amounts.discountTotal),
      shippingTotal: inMoney(order.amounts.shippingTotal),
      taxTotal: inMoney(order.amounts.taxTotal),
      total: inMoney(order.amounts.total),
      refunded: inMoney(order.refunded),
      taxesIncluded: order.taxesIncluded,
    },
    fulfillments: whole.fulfillments.map((fulfillment) => ({
      shippedAt: fulfillment.shippedAt.toISOString(),
      trackingCompany: fulfillment.trackingCompany,
      trackingNumber: fulfillment.trackingNumber,
      trackingUrl: fulfillment.trackingUrl,
      lines: fulfillment.lines.flatMap(({ lineId, quantity }) => {
        const line = lines.find(({ id }) => id === lineId);
        return line === undefined
          ? []
          : [{ title: line.title, variantTitle: line.variantTitle, quantity }];
      }),
    })),
    shippingAddress: order.shippingAddress === null ? null : { ...order.shippingAddress },
    billingAddress: order.billingAddress === null ? null : { ...order.billingAddress },
    payment:
      order.payment === null
        ? null
        : { name: order.payment.name, instructions: order.payment.instructions },
  };
}

/** Whose order it is, as they wrote it; empty when nothing asked for a name. */
function customerNameOf({ billingAddress, shippingAddress }: OrderRecord): string {
  const address = billingAddress ?? shippingAddress;
  return address === null ? '' : `${address.firstName} ${address.lastName}`.trim();
}

export function orderSummaryBody(order: ListedOrder): OrderSummaryBody {
  return {
    id: encodeTypeId(ID_PREFIXES.order, order.id),
    name: order.name,
    placedAt: order.placedAt.toISOString(),
    status: order.status,
    financialStatus: order.financialStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    test: order.test,
    customerId:
      order.customerId === null ? null : encodeTypeId(ID_PREFIXES.customer, order.customerId),
    customerName: customerNameOf(order),
    email: order.email,
    itemCount: order.itemCount,
    total: { amount: order.amounts.total, currency: order.currencyCode },
    tags: [...order.tags],
    version: order.version,
  };
}

/** What was received, by the ledger. */
function capturedOf({ order, transactions }: OrderView): number {
  const received = transactions.filter(
    ({ kind, status }) => status === 'success' && (kind === 'sale' || kind === 'capture'),
  );
  return sumMoney(
    currencyOf(order),
    received.map(({ amount }) => amount),
  ).amount;
}

export function refundPreviewBody({ breakdown, provider }: RefundPreview): RefundPreviewBody {
  return {
    ...breakdown,
    lines: breakdown.lines.map(({ id, ...line }) => ({
      ...line,
      // Verified boundary: the lines of the calculation carry the order's own identifiers.
      lineId: encodeTypeId(ID_PREFIXES.orderLine, id as Uuid),
    })),
    provider: { ...provider },
  };
}

export function orderBody(view: OrderView, images: ReadonlyMap<Uuid, MediaView>): OrderBody {
  const { order, lines, shipping, discounts, taxes, transactions } = view;
  const currency = currencyOf(order);
  const inMoney = (amount: number) => ({ amount, currency });
  const itemCount = lines.reduce((units, { quantity }) => units + quantity, 0);
  return {
    ...orderSummaryBody({ ...order, itemCount, deliveryMethod: shipping?.method ?? null }),
    phone: order.phone,
    locale: order.locale,
    note: order.note,
    attributes: order.attributes.map(({ name, value }) => ({ name, value })),
    lines: lines.map((line) => ({
      id: encodeTypeId(ID_PREFIXES.orderLine, line.id),
      productId: encodeTypeId(ID_PREFIXES.product, line.productId),
      variantId: encodeTypeId(ID_PREFIXES.variant, line.variantId),
      title: line.title,
      variantTitle: line.variantTitle,
      sku: line.sku,
      image: storefrontImageOf(line.imageId === null ? null : (images.get(line.imageId) ?? null)),
      quantity: line.quantity,
      fulfilledQuantity: line.fulfilled,
      refundedQuantity: line.refunded,
      fulfillableQuantity: order.status === 'open' ? fulfillableOf(line) : 0,
      properties: line.properties.map(({ name, value }) => ({ name, value })),
      requiresShipping: line.requiresShipping,
      isCustom: line.isCustom,
      unitPrice: inMoney(line.unitPrice),
      subtotal: inMoney(line.subtotal),
      discount: inMoney(line.discount),
      tax: inMoney(line.tax),
      total: inMoney(line.total),
      taxes: taxesByRate(
        taxes.filter(({ lineId }) => lineId === line.id),
        currency,
      ),
    })),
    discounts: discounts.map(({ code, title, amount }) => ({
      code,
      title,
      amount: inMoney(amount),
    })),
    shipping:
      shipping === null
        ? null
        : {
            title: shipping.title,
            method: shipping.method,
            instructions: shipping.instructions,
            amount: inMoney(shipping.amount),
            discount: inMoney(shipping.discount),
            tax: inMoney(shipping.tax),
          },
    taxes: taxesByRate(taxes, currency),
    totals: {
      subtotal: inMoney(order.amounts.subtotal),
      discountTotal: inMoney(order.amounts.discountTotal),
      shippingTotal: inMoney(order.amounts.shippingTotal),
      taxTotal: inMoney(order.amounts.taxTotal),
      total: inMoney(order.amounts.total),
      refunded: inMoney(order.refunded),
      taxesIncluded: order.taxesIncluded,
    },
    shippingAddress: order.shippingAddress === null ? null : { ...order.shippingAddress },
    billingAddress: order.billingAddress === null ? null : { ...order.billingAddress },
    payment:
      order.payment === null
        ? null
        : { provider: order.payment.provider, name: order.payment.name },
    transactions: transactions.map((transaction) => ({
      id: encodeTypeId(ID_PREFIXES.transaction, transaction.id),
      kind: transaction.kind,
      status: transaction.status,
      amount: { amount: transaction.amount.amount, currency: transaction.amount.currency },
      provider: transaction.provider,
      // What staff recorded and what a provider refused have an identifier of ours there.
      providerRef:
        transaction.sessionId === null ||
        (transaction.kind === 'refund' && transaction.status === 'failure')
          ? ''
          : transaction.providerRef,
      processedAt: transaction.processedAt.toISOString(),
    })),
    risk: view.risk === null ? null : { level: view.risk.level, reasons: [...view.risk.reasons] },
    disputes: view.disputes.map((dispute) => ({
      id: encodeTypeId(ID_PREFIXES.paymentDispute, dispute.id),
      status: dispute.status,
      reason: dispute.reason,
      amount: { amount: dispute.amount.amount, currency: dispute.amount.currency },
      provider: dispute.provider,
      byHand: dispute.providerRef === null,
      respondBy: dispute.respondBy?.toISOString() ?? null,
      openedAt: dispute.openedAt.toISOString(),
      updatedAt: dispute.updatedAt.toISOString(),
      closedAt: dispute.closedAt?.toISOString() ?? null,
    })),
    fulfillments: view.fulfillments.map((fulfillment) => ({
      id: encodeTypeId(ID_PREFIXES.fulfillment, fulfillment.id),
      status: fulfillment.status,
      trackingCompany: fulfillment.trackingCompany,
      trackingNumber: fulfillment.trackingNumber,
      trackingUrl: fulfillment.trackingUrl,
      lines: fulfillment.lines.map(({ lineId, quantity }) => ({
        lineId: encodeTypeId(ID_PREFIXES.orderLine, lineId),
        quantity,
      })),
      shippedAt: fulfillment.shippedAt.toISOString(),
      updatedAt: fulfillment.updatedAt.toISOString(),
    })),
    refunds: view.refunds.map((refund) => ({
      id: encodeTypeId(ID_PREFIXES.refund, refund.id),
      status: refund.status,
      method: refund.method,
      amount: inMoney(refund.amount),
      shippingAmount: inMoney(refund.shippingAmount),
      reason: refund.reason,
      note: refund.note,
      errorCode: refund.errorCode,
      lines: refund.lines.map((line) => ({
        lineId: encodeTypeId(ID_PREFIXES.orderLine, line.lineId),
        quantity: line.quantity,
        amount: inMoney(line.amount),
        restock: line.restock,
      })),
      createdAt: refund.createdAt.toISOString(),
      settledAt: refund.settledAt?.toISOString() ?? null,
    })),
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    cancelReason: order.cancelReason,
    paymentAction: order.paymentAction,
    captureBefore: view.heldUntil?.toISOString() ?? null,
    actions: [
      ...afterSaleActionsOf(
        { ...view, paymentAction: order.paymentAction },
        {
          captured: capturedOf(view),
          refunded: order.refunded,
        },
      ),
    ],
    updatedAt: order.updatedAt.toISOString(),
  };
}

export function orderEventBody(
  { id, type, message, data, actor, createdAt }: TimelineEntry,
  names: ReadonlyMap<Uuid, { readonly name: string }>,
): OrderEventBody {
  const { reason, restocked, variantIds, added, removed, units, amount, refundMethod } = data;
  const { disputeStatus = null } = data;
  return {
    id: encodeTypeId(ID_PREFIXES.orderEvent, id),
    type,
    message,
    data: {
      ...(reason === undefined ? {} : { reason }),
      ...(restocked === undefined ? {} : { restocked }),
      ...(variantIds === undefined ? {} : { variantIds: [...variantIds] }),
      ...(added === undefined ? {} : { added: [...added] }),
      ...(removed === undefined ? {} : { removed: [...removed] }),
      ...(units === undefined ? {} : { units }),
      ...(amount === undefined ? {} : { amount: { ...amount } }),
      disputeStatus,
      ...(refundMethod === undefined ? {} : { refundMethod }),
    },
    actor: {
      type: actor.type,
      name: actor.type === 'user' ? (names.get(actor.id)?.name ?? null) : null,
    },
    createdAt: createdAt.toISOString(),
  };
}

export function ownOrderBody(order: ListedOrder, statusToken: string): OwnOrderBody {
  return {
    name: order.name,
    statusToken,
    placedAt: order.placedAt.toISOString(),
    status: order.status,
    financialStatus: order.financialStatus,
    fulfillmentStatus: order.fulfillmentStatus,
    deliveryMethod: order.deliveryMethod,
    total: { amount: order.amounts.total, currency: order.currencyCode },
  };
}

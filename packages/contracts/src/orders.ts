// Orders for their merchant (P4-WP8; API design §10.2; commerce flows §7; ORD-001 to ORD-005,
// TAX-003): the list, one order with everything in it, its timeline, and what staff do with it. An
// order says what was sold: its lines and amounts never change here. What is sent and given back
// afterwards (P4-WP9; commerce flows §8) is beside them. Its shopper's side is
// `checkout.ts` (the status page) and `listOwnOrders` below (the account, SFR-009).
import { z } from 'zod';

import { CART_LINES_MAX, CartProperty } from './carts.ts';
import { Price } from './catalog.ts';
import { CheckoutAddress } from './checkout-address.ts';
import { OrderId, ORDER_TOKEN_PATTERN } from './checkout.ts';
import { CustomerId } from './customers.ts';
import { DELIVERY_METHODS } from './delivery-methods.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, rangeFilter, searchParam, sortParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { Money, StorefrontImage } from './storefront.ts';
import { StoreId } from './tenancy.ts';

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const ORDER_TAGS_MAX = 50;
export const ORDER_TAG_MAX_LENGTH = 40;
export const ORDER_COMMENT_MAX_LENGTH = 5_000;
export const TRACKING_TEXT_MAX_LENGTH = 100;
export const TRACKING_URL_MAX_LENGTH = 2_000;

export const ORDER_STATUS_VALUES = ['open', 'archived', 'cancelled'] as const;
export const ORDER_FINANCIAL_STATUS_VALUES = [
  'pending',
  'authorized',
  'paid',
  'partially_refunded',
  'refunded',
  'voided',
] as const;
export const ORDER_FULFILLMENT_STATUS_VALUES = [
  'unfulfilled',
  'partially_fulfilled',
  'fulfilled',
  'not_required',
] as const;
export const ORDER_CANCEL_REASONS = [
  'customer',
  'out_of_stock',
  'fraud',
  'unpaid',
  'other',
] as const;
export const ORDER_ACTIONS = [
  'cancel',
  'archive',
  'unarchive',
  'mark_paid',
  'capture',
  'void',
  'fulfill',
  'refund',
] as const;
const FULFILLMENT_STATUS_VALUES = ['pending', 'shipped', 'delivered', 'cancelled'] as const;
const REFUND_STATUS_VALUES = ['pending', 'succeeded', 'failed'] as const;
const REFUND_METHOD_VALUES = ['provider', 'manual'] as const;
export const REFUND_REASONS = ['returned', 'damaged', 'out_of_stock', 'customer', 'other'] as const;
export const ORDER_EVENT_TYPES = [
  'placed',
  'paid',
  'oversold',
  'cancelled',
  'archived',
  'unarchived',
  'tags_changed',
  'comment',
  'fulfilled',
  'tracking_changed',
  'refunded',
  'refund_failed',
  'authorized',
  'capture_requested',
  'capture_failed',
  'void_requested',
  'voided',
  'capture_due',
  'dispute_opened',
  'dispute_changed',
] as const;

/** What a payment's provider thinks of it (PAY-010). */
export const PAYMENT_RISK_LEVELS = ['normal', 'elevated', 'high'] as const;
export const DISPUTE_REASONS = [
  'fraudulent',
  'not_received',
  'not_as_described',
  'duplicate',
  'other',
] as const;
export const DISPUTE_STATUSES = ['needs_response', 'under_review', 'won', 'lost'] as const;
/** How many disputes staff can record of one order. */
export const DISPUTES_MAX = 20;

const tag = z.string().trim().min(1).max(ORDER_TAG_MAX_LENGTH);

const summaryFields = {
  id: OrderId,
  name: z.string().meta({ description: 'The number with the store’s prefix and suffix.' }),
  placedAt: Timestamp,
  status: z.enum(ORDER_STATUS_VALUES),
  financialStatus: z.enum(ORDER_FINANCIAL_STATUS_VALUES),
  fulfillmentStatus: z.enum(ORDER_FULFILLMENT_STATUS_VALUES),
  test: z.boolean().meta({ description: 'Paid in a provider’s sandbox: no money moved.' }),
  customerId: CustomerId.nullable(),
  customerName: z.string().meta({
    description: 'As the order’s billing address, or else its shipping address, names them.',
  }),
  email: z.string(),
  itemCount: z.int().nonnegative().meta({ description: 'Units over all lines.' }),
  total: Money,
  tags: z.array(z.string()),
  version: z.int().positive(),
};

export const OrderSummary = z.object(summaryFields).meta({ id: 'OrderSummary' });

export const OrderLine = z
  .object({
    id: typeIdSchema('orderLine'),
    productId: typeIdSchema('product'),
    variantId: typeIdSchema('variant'),
    title: z.string(),
    variantTitle: z.string(),
    sku: z.string().nullable(),
    image: StorefrontImage.nullable(),
    quantity: z.int().positive(),
    fulfilledQuantity: z.int().nonnegative(),
    refundedQuantity: z.int().nonnegative(),
    fulfillableQuantity: z.int().nonnegative().meta({
      description: 'Units still to be sent: neither sent nor refunded before that.',
    }),
    properties: z.array(CartProperty),
    requiresShipping: z.boolean(),
    isCustom: z.boolean().default(false).meta({
      description:
        'An item staff wrote themselves (ORD-008): `productId` and `variantId` then name nothing.',
    }),
    unitPrice: Money,
    subtotal: Money,
    discount: Money,
    tax: Money,
    total: Money,
    taxes: z.array(z.object({ title: z.string(), rate: z.string(), amount: Money })),
  })
  .meta({ id: 'OrderLine', description: 'As it was sold, whatever became of the product since.' });

export const OrderTransaction = z
  .object({
    id: typeIdSchema('transaction'),
    kind: z.enum(['authorization', 'capture', 'sale', 'refund', 'void']),
    status: z.enum(['pending', 'success', 'failure']),
    amount: Money,
    provider: z.string(),
    providerRef: z.string().meta({
      description: 'What the provider calls it; empty for a payment staff recorded.',
    }),
    processedAt: Timestamp,
  })
  .meta({ id: 'OrderTransaction' });

const trackingText = z.string().trim().max(TRACKING_TEXT_MAX_LENGTH);

/** Empty while nobody gave them. */
const trackingFields = {
  trackingCompany: trackingText,
  trackingNumber: trackingText,
  trackingUrl: z
    .union([
      z.literal(''),
      z.url({ protocol: /^https?$/, hostname: z.regexes.domain }).max(TRACKING_URL_MAX_LENGTH),
    ])
    .meta({ description: 'An `http` or `https` address where the shopper follows the parcel.' }),
};

export const OrderFulfillment = z
  .object({
    id: typeIdSchema('fulfillment'),
    status: z.enum(FULFILLMENT_STATUS_VALUES),
    trackingCompany: z.string(),
    trackingNumber: z.string(),
    trackingUrl: z.string(),
    lines: z.array(z.object({ lineId: typeIdSchema('orderLine'), quantity: z.int().positive() })),
    shippedAt: Timestamp,
    updatedAt: Timestamp,
  })
  .meta({ id: 'OrderFulfillment', description: 'What was sent together (FUL-002).' });

export const OrderRefund = z
  .object({
    id: typeIdSchema('refund'),
    status: z.enum(REFUND_STATUS_VALUES).meta({
      description:
        '`pending` until the provider has answered; `failed`: it refused, and no money moved.',
    }),
    method: z.enum(REFUND_METHOD_VALUES).meta({
      description: '`manual`: staff give the money back themselves, outside the platform.',
    }),
    amount: Money,
    shippingAmount: Money.meta({ description: 'What of the amount is for the shipping.' }),
    reason: z.enum(REFUND_REASONS),
    note: z.string(),
    errorCode: z.string().nullable().meta({ description: 'The provider’s, of a refusal.' }),
    lines: z.array(
      z.object({
        lineId: typeIdSchema('orderLine'),
        quantity: z.int().positive(),
        amount: Money,
        restock: z.boolean(),
      }),
    ),
    createdAt: Timestamp,
    settledAt: Timestamp.nullable(),
  })
  .meta({ id: 'OrderRefund', description: 'Money given back, or to be (PAY-004).' });

export const OrderRisk = z
  .object({
    level: z.enum(PAYMENT_RISK_LEVELS),
    reasons: z.array(z.string()).meta({ description: 'In the provider’s own words or codes.' }),
  })
  .meta({ id: 'OrderRisk', description: 'What the payment’s provider thinks of it (PAY-010).' });

export const OrderDispute = z
  .object({
    id: typeIdSchema('paymentDispute'),
    status: z.enum(DISPUTE_STATUSES).meta({
      description: '`lost`: the bank took the money back; `won`: the merchant keeps it.',
    }),
    reason: z.enum(DISPUTE_REASONS),
    amount: Money,
    provider: z.string(),
    byHand: z.boolean().meta({
      description: 'Staff recorded it. What the provider reports is changed by the provider alone.',
    }),
    respondBy: Timestamp.nullable().meta({ description: 'Until when the bank takes an answer.' }),
    openedAt: Timestamp,
    updatedAt: Timestamp,
    closedAt: Timestamp.nullable(),
  })
  .meta({
    id: 'OrderDispute',
    description:
      'The shopper asked their bank for the money back (PAY-010). It moves no money here: what is ' +
      'given back is a refund.',
  });

export const Order = z
  .object({
    ...summaryFields,
    phone: z.string(),
    locale: z.string(),
    note: z.string().meta({ description: 'The shopper’s, from the checkout.' }),
    attributes: z.array(CartProperty),
    lines: z.array(OrderLine),
    discounts: z.array(z.object({ code: z.string().nullable(), title: z.string(), amount: Money })),
    shipping: z
      .object({
        title: z.string(),
        method: z.enum(DELIVERY_METHODS).default('shipping'),
        instructions: z.string().default(''),
        amount: Money,
        discount: Money,
        tax: Money,
      })
      .nullable()
      .meta({ description: '`null` when nothing ships.' }),
    taxes: z
      .array(z.object({ title: z.string(), rate: z.string(), amount: Money }))
      .meta({ description: 'By rate, in percent, over the whole order (TAX-003).' }),
    totals: z.object({
      subtotal: Money,
      discountTotal: Money,
      shippingTotal: Money,
      taxTotal: Money,
      total: Money,
      refunded: Money,
      taxesIncluded: z.boolean(),
    }),
    shippingAddress: CheckoutAddress.nullable(),
    billingAddress: CheckoutAddress.nullable().meta({
      description: '`null` when it is the shipping address.',
    }),
    payment: z
      .object({ provider: z.string(), name: z.string() })
      .nullable()
      .meta({ description: '`null` when there was nothing to pay.' }),
    paymentAction: z.enum(['capture', 'void']).nullable().default(null).meta({
      description: 'What was asked of a held payment and its provider has not answered yet.',
    }),
    captureBefore: Timestamp.nullable().default(null).meta({
      description: 'Until when a held payment can be taken (PAY-009).',
    }),
    transactions: z.array(OrderTransaction).meta({ description: 'The oldest first.' }),
    risk: OrderRisk.nullable().default(null).meta({
      description: '`null` when the provider says nothing of it.',
    }),
    disputes: z.array(OrderDispute).default([]).meta({ description: 'The oldest first.' }),
    fulfillments: z.array(OrderFulfillment).meta({ description: 'The oldest first.' }),
    refunds: z.array(OrderRefund).meta({ description: 'The oldest first.' }),
    cancelledAt: Timestamp.nullable(),
    cancelReason: z.enum(ORDER_CANCEL_REASONS).nullable(),
    actions: z.array(z.enum(ORDER_ACTIONS)).meta({
      description: 'What can be done with the order as it is now; anything else answers 409.',
    }),
    updatedAt: Timestamp,
  })
  .meta({ id: 'Order' });

export const OrderEvent = z
  .object({
    id: typeIdSchema('orderEvent'),
    type: z.enum(ORDER_EVENT_TYPES),
    message: z.string().nullable().meta({ description: 'In a staff member’s own words.' }),
    data: z.object({
      reason: z.enum(ORDER_CANCEL_REASONS).optional(),
      restocked: z.boolean().optional(),
      variantIds: z.array(typeIdSchema('variant')).optional(),
      added: z.array(z.string()).optional(),
      removed: z.array(z.string()).optional(),
      units: z.int().positive().optional().meta({ description: 'How many were sent.' }),
      amount: Money.optional().meta({ description: 'Of the refund or the dispute.' }),
      disputeStatus: z.enum(DISPUTE_STATUSES).nullable().default(null).meta({
        description: '`null` for what is not of a dispute.',
      }),
      refundMethod: z.enum(REFUND_METHOD_VALUES).optional(),
    }),
    actor: z.object({
      type: z.enum(['user', 'staff', 'app', 'shopper', 'system']),
      name: z.string().nullable().meta({ description: 'Of a member of staff; else `null`.' }),
    }),
    createdAt: Timestamp,
  })
  .meta({ id: 'OrderEvent', description: 'An entry of an order’s timeline (ORD-002).' });

const adminTags = ['Orders'];
const storeParams = z.object({ storeId: StoreId });
const orderParams = z.object({ storeId: StoreId, orderId: OrderId });
const ORDERS_PATH = '/admin/v1/stores/{storeId}/orders';
const ORDER_PATH = `${ORDERS_PATH}/{orderId}`;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listOrders = defineRoute({
  operationId: 'listOrders',
  surface: 'admin',
  method: 'GET',
  path: ORDERS_PATH,
  summary: 'List orders',
  description: '`q` finds a part of the number, the email or the name on the addresses.',
  tags: adminTags,
  permission: 'orders:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['placedAt'], '-placedAt'),
    q: searchParam,
    status: z.enum(ORDER_STATUS_VALUES).optional(),
    financialStatus: z.enum(ORDER_FINANCIAL_STATUS_VALUES).optional(),
    fulfillmentStatus: z.enum(ORDER_FULFILLMENT_STATUS_VALUES).optional(),
    tag: tag.optional(),
    customerId: CustomerId.optional(),
    ...rangeFilter('placedAt', z.iso.datetime({ offset: true })),
  }),
  responses: { 200: listOf(OrderSummary), ...refusals, 422: Problem },
});

export const getOrder = defineRoute({
  operationId: 'getOrder',
  surface: 'admin',
  method: 'GET',
  path: ORDER_PATH,
  summary: 'Get an order',
  tags: adminTags,
  permission: 'orders:read',
  versioned: true,
  params: orderParams,
  responses: { 200: Order, ...refusals },
});

export const updateOrder = defineRoute({
  operationId: 'updateOrder',
  surface: 'admin',
  method: 'PATCH',
  path: ORDER_PATH,
  summary: 'Change an order’s tags',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.updated',
  versioned: true,
  params: orderParams,
  body: z
    .object({
      tags: z
        .array(tag)
        .max(ORDER_TAGS_MAX)
        .refine((list) => new Set(list.map((each) => each.toLowerCase())).size === list.length, {
          error: 'Each tag may appear once.',
        }),
    })
    .meta({ id: 'UpdateOrderBody' }),
  responses: { 200: Order, ...refusals, 412: versionConflictOf(Order), 422: Problem },
});

export const cancelOrder = defineRoute({
  operationId: 'cancelOrder',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/cancel`,
  summary: 'Cancel an order',
  description:
    'While it is open and not wholly fulfilled. What was not fulfilled is no longer committed: ' +
    'with `restock` it can be sold again, without it the units leave the stock. An order that ' +
    'was never paid is voided; what was paid stays paid until it is refunded (`refundOrder`).',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.cancelled',
  idempotency: 'required',
  params: orderParams,
  body: z
    .object({
      reason: z.enum(ORDER_CANCEL_REASONS),
      restock: z.boolean(),
      note: z.string().trim().max(ORDER_COMMENT_MAX_LENGTH).default('').meta({
        description: 'For the timeline; the shopper does not see it.',
      }),
    })
    .meta({ id: 'CancelOrderBody' }),
  responses: { 200: Order, ...refusals, 409: Problem, 422: Problem },
});

export const archiveOrder = defineRoute({
  operationId: 'archiveOrder',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/archive`,
  summary: 'Archive an order',
  description: 'Puts a finished order out of sight. An open one only.',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.archived',
  idempotency: 'required',
  params: orderParams,
  responses: { 200: Order, ...refusals, 409: Problem },
});

export const unarchiveOrder = defineRoute({
  operationId: 'unarchiveOrder',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/unarchive`,
  summary: 'Open an archived order again',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.unarchived',
  idempotency: 'required',
  params: orderParams,
  responses: { 200: Order, ...refusals, 409: Problem },
});

export const markOrderPaid = defineRoute({
  operationId: 'markOrderPaid',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/mark-paid`,
  summary: 'Record that an order was paid',
  description:
    'For cash on delivery and bank transfers: the whole total, received outside the platform. ' +
    'Only while the payment is pending and the order is not cancelled.',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.marked_paid',
  idempotency: 'required',
  params: orderParams,
  responses: { 200: Order, ...refusals, 409: Problem },
});

const heldPayment = {
  surface: 'admin',
  method: 'POST',
  tags: adminTags,
  idempotency: 'required',
  params: orderParams,
  responses: { 200: Order, ...refusals, 409: Problem },
} as const;

export const captureOrderPayment = defineRoute({
  ...heldPayment,
  operationId: 'captureOrderPayment',
  path: `${ORDER_PATH}/capture`,
  summary: 'Take the money of a held payment',
  description:
    'The whole of it (PAY-009). The answer says `paymentAction`: the order is `paid` once the ' +
    'provider has done it, usually within seconds.',
  permission: 'orders:write',
  audit: 'order.capture_requested',
});

export const voidOrderPayment = defineRoute({
  ...heldPayment,
  operationId: 'voidOrderPayment',
  path: `${ORDER_PATH}/void`,
  summary: 'Give a held payment up',
  description: 'The shopper keeps their money; the order can then be cancelled.',
  permission: 'orders:write',
  audit: 'order.void_requested',
});

export const listOrderEvents = defineRoute({
  operationId: 'listOrderEvents',
  surface: 'admin',
  method: 'GET',
  path: `${ORDER_PATH}/events`,
  summary: 'List an order’s timeline',
  description: 'The newest first.',
  tags: adminTags,
  permission: 'orders:read',
  params: orderParams,
  query: z.object({ ...pageQuery }),
  responses: { 200: listOf(OrderEvent), ...refusals, 422: Problem },
});

export const createOrderComment = defineRoute({
  operationId: 'createOrderComment',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/events`,
  summary: 'Add a note to an order’s timeline',
  description: 'For staff only; the shopper never sees it. A note is never changed or deleted.',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.commented',
  params: orderParams,
  body: z
    .object({ message: z.string().trim().min(1).max(ORDER_COMMENT_MAX_LENGTH) })
    .meta({ id: 'CreateOrderCommentBody' }),
  responses: { 201: OrderEvent, ...refusals, 422: Problem },
});

const fulfillmentParams = z.object({
  storeId: StoreId,
  orderId: OrderId,
  fulfillmentId: typeIdSchema('fulfillment'),
});

const lineUnits = z.object({ lineId: typeIdSchema('orderLine'), quantity: z.int().positive() });

/** Each line once. */
const linesOf = <T extends z.ZodType<{ readonly lineId: string }>>(line: T) =>
  z
    .array(line)
    .max(CART_LINES_MAX)
    .refine((lines) => new Set(lines.map(({ lineId }) => lineId)).size === lines.length, {
      error: 'Each line may appear once.',
    });

export const fulfillOrder = defineRoute({
  operationId: 'fulfillOrder',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/fulfillments`,
  summary: 'Record what was sent of an order',
  description:
    'Some or all of the units still to be sent; they leave the stock. While the order is open, ' +
    'whether paid or not. A line that needs no shipping cannot be sent. While a refund is ' +
    'pending, 409: it decides what is left to send.',
  tags: adminTags,
  permission: 'orders:fulfill',
  audit: 'order.fulfilled',
  idempotency: 'required',
  params: orderParams,
  body: z
    .object({
      lines: linesOf(lineUnits).min(1),
      trackingCompany: trackingFields.trackingCompany.default(''),
      trackingNumber: trackingFields.trackingNumber.default(''),
      trackingUrl: trackingFields.trackingUrl.default(''),
    })
    .meta({ id: 'FulfillOrderBody' }),
  responses: { 201: Order, ...refusals, 409: Problem, 422: Problem },
});

export const updateFulfillment = defineRoute({
  operationId: 'updateFulfillment',
  surface: 'admin',
  method: 'PATCH',
  path: `${ORDER_PATH}/fulfillments/{fulfillmentId}`,
  summary: 'Change the tracking of what was sent',
  description: 'What is absent stays as it is.',
  tags: adminTags,
  permission: 'orders:fulfill',
  audit: 'order.fulfillment_updated',
  params: fulfillmentParams,
  body: z.object(trackingFields).partial().meta({ id: 'UpdateFulfillmentBody' }),
  responses: { 200: Order, ...refusals, 422: Problem },
});

export const RefundPreview = z
  .object({
    lines: z.array(
      z.object({
        lineId: typeIdSchema('orderLine'),
        quantity: z.int().positive(),
        subtotal: Money,
        discount: Money,
        tax: Money,
        total: Money.meta({ description: 'What the shopper paid for these units.' }),
      }),
    ),
    shipping: Money,
    maximumShipping: Money.meta({ description: 'What was paid for shipping and not given back.' }),
    suggested: Money.meta({ description: 'The lines and the shipping, within the maximum.' }),
    maximum: Money.meta({ description: 'What was received and not given back.' }),
    provider: z
      .object({
        refunds: z.enum(['any', 'whole', 'none']).meta({
          description: '`whole`: only the whole payment at once.',
        }),
        reason: z
          .enum(['manual_payment', 'not_offered', 'window_closed', 'already_refunded'])
          .nullable()
          .meta({
            description: 'Why the provider gives nothing back, for `none`.',
          }),
      })
      .meta({ description: 'What the payment’s provider can give back by itself.' }),
  })
  .meta({ id: 'RefundPreview' });

export const calculateOrderRefund = defineRoute({
  operationId: 'calculateOrderRefund',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/refunds/calculate`,
  summary: 'Preview a refund',
  description: 'What the units and the shipping come to. Changes nothing.',
  tags: adminTags,
  permission: 'orders:refund',
  changesNothing: true,
  params: orderParams,
  body: z
    .object({ lines: linesOf(lineUnits).default([]), shippingAmount: Price.default({ amount: 0 }) })
    .meta({ id: 'CalculateOrderRefundBody' }),
  responses: { 200: RefundPreview, ...refusals, 409: Problem, 422: Problem },
});

export const refundOrder = defineRoute({
  operationId: 'refundOrder',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/refunds`,
  summary: 'Refund an order in full or in part',
  description:
    'With `provider`, the payment’s provider gives the money back to where it came from; the ' +
    'refund answers `pending`, and the order follows once the provider has answered. With ' +
    '`manual`, staff do it themselves and this records it at once. One refund at a time.',
  tags: adminTags,
  permission: 'orders:refund',
  audit: 'order.refund_requested',
  idempotency: 'required',
  params: orderParams,
  body: z
    .object({
      lines: linesOf(
        lineUnits.extend({
          restock: z.boolean().meta({ description: 'Whether the units can be sold again.' }),
        }),
      ).default([]),
      shippingAmount: Price.default({ amount: 0 }),
      amount: Price.meta({
        description: 'What is given back in all: `suggested`, or another up to `maximum`.',
      }),
      method: z.enum(REFUND_METHOD_VALUES),
      reason: z.enum(REFUND_REASONS),
      note: z.string().trim().max(ORDER_COMMENT_MAX_LENGTH).default('').meta({
        description: 'For staff; the shopper does not see it.',
      }),
    })
    .meta({ id: 'RefundOrderBody' }),
  responses: { 201: Order, ...refusals, 409: Problem, 422: Problem },
});

const respondBy = z.iso
  .datetime({ offset: true })
  .nullable()
  .meta({ description: 'Until when the bank takes an answer.' });

export const recordOrderDispute = defineRoute({
  operationId: 'recordOrderDispute',
  surface: 'admin',
  method: 'POST',
  path: `${ORDER_PATH}/disputes`,
  summary: 'Record a dispute of an order’s payment',
  description:
    'For what the bank tells the merchant and not the platform. 409 for an order nobody paid, and ' +
    `beyond ${String(DISPUTES_MAX)} disputes. No money moves by it.`,
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.dispute_recorded',
  idempotency: 'required',
  params: orderParams,
  body: z
    .object({
      reason: z.enum(DISPUTE_REASONS),
      amount: Price.meta({ description: 'What the shopper wants back, up to what was paid.' }),
      status: z.enum(DISPUTE_STATUSES).default('needs_response'),
      respondBy: respondBy.default(null),
    })
    .meta({ id: 'RecordOrderDisputeBody' }),
  responses: { 201: Order, ...refusals, 409: Problem, 422: Problem },
});

export const updateOrderDispute = defineRoute({
  operationId: 'updateOrderDispute',
  surface: 'admin',
  method: 'PATCH',
  path: `${ORDER_PATH}/disputes/{disputeId}`,
  summary: 'Change a dispute that staff recorded',
  description: '409 for one that the payment provider reports.',
  tags: adminTags,
  permission: 'orders:write',
  audit: 'order.dispute_updated',
  params: orderParams.extend({ disputeId: typeIdSchema('paymentDispute') }),
  body: z
    .object({ status: z.enum(DISPUTE_STATUSES), respondBy })
    .partial()
    .refine((changes) => Object.values(changes).some((value) => value !== undefined), {
      error: 'Change the status or the time.',
    })
    .meta({ id: 'UpdateOrderDisputeBody' }),
  responses: { 200: Order, ...refusals, 409: Problem, 422: Problem },
});

export const ORDER_ROUTES = Object.freeze([
  listOrders,
  getOrder,
  updateOrder,
  cancelOrder,
  archiveOrder,
  unarchiveOrder,
  markOrderPaid,
  captureOrderPayment,
  voidOrderPayment,
  listOrderEvents,
  createOrderComment,
  fulfillOrder,
  updateFulfillment,
  calculateOrderRefund,
  refundOrder,
  recordOrderDispute,
  updateOrderDispute,
] as const);

/** One of a shopper's orders, in their account. */
export const OwnOrder = z
  .object({
    name: z.string(),
    statusToken: z.string().regex(ORDER_TOKEN_PATTERN).meta({
      description: 'Opens the order’s status page (`getStorefrontOrder`).',
    }),
    placedAt: Timestamp,
    status: z.enum(ORDER_STATUS_VALUES),
    financialStatus: z.enum(ORDER_FINANCIAL_STATUS_VALUES),
    fulfillmentStatus: z.enum(ORDER_FULFILLMENT_STATUS_VALUES),
    deliveryMethod: z.enum(DELIVERY_METHODS).nullable().default(null).meta({
      description: '`null` when there was nothing to deliver.',
    }),
    total: Money,
  })
  .meta({ id: 'OwnOrder' });

export const listOwnOrders = defineRoute({
  operationId: 'listOwnOrders',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/customers/me/orders',
  summary: 'List the signed-in customer’s orders',
  description: 'The newest first.',
  tags: ['Customer account'],
  customerToken: true,
  query: z.object({ ...pageQuery }),
  responses: { 200: listOf(OwnOrder), ...refusals, 422: Problem },
});

export const SHOPPER_ORDER_ROUTES = Object.freeze([listOwnOrders] as const);

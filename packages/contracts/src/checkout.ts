// The Storefront API's checkout (P4-WP7; API design §10.3; commerce flows §4): what a cart ships
// for, how it can be paid, the payment, its completion into an order, and the order's status page.
// The cart's contact, addresses and choices are the cart's own (`carts.ts`). A cart is proved by
// `X-Cart-Token`; an order by the unguessable token of its status page. Nothing is cacheable.
import { z } from 'zod';

import { Cart, CartId, CartProperty } from './carts.ts';
import { VariantId } from './catalog.ts';
import { DELIVERY_METHODS } from './delivery-methods.ts';
import { typeIdSchema } from './ids.ts';
import { PaymentProviderId } from './payments.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { CheckoutAddress } from './checkout-address.ts';
import { Money, StorefrontImage } from './storefront.ts';

const tags = ['Checkout'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const PaymentSessionId = typeIdSchema('paymentSession');
export const OrderId = typeIdSchema('order');

/** The token of an order's status page: 32 bytes in base64url. */
export const ORDER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** What the return address of a payment gains: the payment it is about. */
export const PAYMENT_SESSION_PARAMETER = 'payment';

export const ShippingRateOffer = z
  .object({
    code: z.string().meta({ description: 'Names the rate when it is chosen.' }),
    name: z.string(),
    amount: Money.meta({ description: 'Before discounts and tax.' }),
    deliveryEstimate: z.string().meta({ description: 'In the merchant’s words; may be empty.' }),
    selected: z.boolean(),
    method: z.enum(DELIVERY_METHODS).default('shipping'),
    instructions: z.string().default('').meta({
      description: 'Where and when to collect it, or when it is brought (FUL-004).',
    }),
  })
  .meta({ id: 'ShippingRateOffer' });

export const ShippingOffer = z
  .object({
    status: z.enum(['not_required', 'address_needed', 'no_zone', 'no_rate', 'available']).meta({
      description:
        '`not_required`: nothing of the cart ships; `address_needed`: give the shipping address ' +
        'first; `no_zone`: the store does not ship there; `no_rate`: it does, but not this cart.',
    }),
    rates: z.array(ShippingRateOffer).meta({ description: 'The cheapest first.' }),
  })
  .meta({ id: 'ShippingOffer' });

export const CheckoutPaymentMethod = z
  .object({
    id: PaymentProviderId,
    name: z.string().meta({ description: 'As the merchant calls it.' }),
    flow: z.enum(['redirect', 'manual']).meta({
      description:
        '`redirect`: pay on the provider’s page, after creating a payment session; `manual`: ' +
        'complete the checkout directly, and pay the merchant later.',
    }),
    instructions: z.string().meta({ description: 'For a manual method; may be empty.' }),
    test: z.boolean().meta({ description: 'A sandbox: no money moves.' }),
  })
  .meta({ id: 'CheckoutPaymentMethod' });

export const PaymentSessionView = z
  .object({
    id: PaymentSessionId,
    status: z.enum([
      'pending',
      'requires_action',
      'authorized',
      'captured',
      'failed',
      'canceled',
      'expired',
    ]),
    amount: Money,
    redirectUrl: z
      .string()
      .nullable()
      .meta({ description: 'Send the shopper there to pay; `null` once there is an outcome.' }),
    expiresAt: Timestamp,
  })
  .meta({ id: 'PaymentSession' });

export const PlacedOrder = z
  .object({
    id: OrderId,
    name: z.string().meta({ description: 'The order number as people read it.' }),
    statusToken: z
      .string()
      .regex(ORDER_TOKEN_PATTERN)
      .meta({ description: 'Opens the order’s status page. Whoever has it sees the order.' }),
  })
  .meta({ id: 'PlacedOrder' });

/** Of every checkout route: no store credential; a store out of service; no such cart. */
const refusals = { 401: Problem, 403: Problem, 404: Problem };

const CART_PATH = '/storefront/v1/carts/{cartId}';
const cartParams = z.object({ cartId: CartId });

const expectedTotal = Money.optional().meta({
  description:
    'The total the shopper was shown: 409 with `meta.reason` `total_changed` when it is another now.',
});

const termsAccepted = z.boolean().default(false).meta({
  description: 'Whether the shopper accepted the terms; needed where the store requires it.',
});

export const listCartShippingRates = defineRoute({
  operationId: 'listCartShippingRates',
  surface: 'storefront',
  method: 'GET',
  path: `${CART_PATH}/shipping-rates`,
  summary: 'List the shipping rates of a cart',
  description: 'For its shipping address, its weight and what its goods cost after discounts.',
  tags,
  cartToken: true,
  params: cartParams,
  responses: { 200: ShippingOffer, ...refusals },
});

export const selectCartShippingRate = defineRoute({
  operationId: 'selectCartShippingRate',
  surface: 'storefront',
  method: 'PUT',
  path: `${CART_PATH}/shipping-rate`,
  summary: 'Choose a shipping rate',
  description:
    'Answers the cart with its final totals. 422 for a rate that is not offered. A choice that is ' +
    'no longer offered once the cart changed is dropped.',
  tags,
  cartToken: true,
  params: cartParams,
  body: z.object({ code: z.string().min(1).max(100) }).meta({ id: 'SelectShippingRateBody' }),
  responses: { 200: Cart, ...refusals, 409: Problem, 422: Problem },
});

/** Served with the cart: their use cases are the cart's. */
export const CART_SHIPPING_ROUTES = Object.freeze([
  listCartShippingRates,
  selectCartShippingRate,
] as const);

export const listCheckoutPaymentMethods = defineRoute({
  operationId: 'listCheckoutPaymentMethods',
  surface: 'storefront',
  method: 'GET',
  path: `${CART_PATH}/payment-methods`,
  summary: 'List how a cart can be paid',
  description:
    'In the merchant’s order. A method whose provider does not answer is left out for a while. ' +
    '`required` is false when there is nothing to pay: complete the checkout without a method.',
  tags,
  cartToken: true,
  params: cartParams,
  responses: {
    200: z
      .object({ required: z.boolean(), data: z.array(CheckoutPaymentMethod) })
      .meta({ id: 'CheckoutPaymentMethods' }),
    ...refusals,
  },
});

export const createPaymentSession = defineRoute({
  operationId: 'createPaymentSession',
  surface: 'storefront',
  method: 'POST',
  path: `${CART_PATH}/payment-sessions`,
  summary: 'Start a payment',
  description:
    'Locks the cart, freezes its totals, holds its stock and claims its discount, then asks the ' +
    'provider for a payment of exactly that amount. The same method again answers the same ' +
    'payment while it is open; another method gives the first one up. Changing the cart gives the ' +
    'payment up too. 422 with what is missing; 409 `insufficient_stock` or 422 ' +
    '`discount_not_applicable` when something was lost to another shopper; 503 ' +
    '`provider_unavailable`, after which another method may be used.',
  tags,
  cartToken: true,
  idempotency: 'never',
  params: cartParams,
  body: z
    .object({
      paymentMethodId: PaymentProviderId,
      termsAccepted,
      expectedTotal,
      returnUrl: z
        .url({ protocol: /^https?$/ })
        .max(2_000)
        .meta({
          description:
            'Where the provider sends the shopper back to: on the store’s own primary domain, or on ' +
            'one of the origins that the publishable key is limited to. It ' +
            `gains the parameter \`${PAYMENT_SESSION_PARAMETER}\`, for \`complete\`.`,
        }),
    })
    .meta({ id: 'CreatePaymentSessionBody' }),
  responses: {
    201: PaymentSessionView,
    ...refusals,
    402: Problem,
    409: Problem,
    422: Problem,
    503: Problem,
  },
});

export const completeCheckout = defineRoute({
  operationId: 'completeCheckout',
  surface: 'storefront',
  method: 'POST',
  path: `${CART_PATH}/complete`,
  summary: 'Complete the checkout',
  description:
    'With `paymentSessionId`: asks the provider, takes the money of an approved payment and makes ' +
    'the order. `pending` while the payment has no outcome yet; 402 when it was declined or its time is ' +
    'over, and the cart is open again. With `paymentMethodId`: a manual method, whose order waits ' +
    'for its payment. With neither: a cart with nothing to pay. A cart makes one order, however ' +
    'often and by whomever it is completed: the same order is answered again.',
  tags,
  cartToken: true,
  idempotency: 'never',
  params: cartParams,
  body: z
    .object({
      paymentSessionId: PaymentSessionId.optional(),
      returnQuery: z
        .string()
        .max(2_000)
        .optional()
        .meta({
          description:
            'With `paymentSessionId`: the query of the address the provider sent the shopper back ' +
            'to. It proves nothing. Where it says that they did not pay, a payment without an ' +
            'outcome is given up at once instead of answering `pending`.',
        }),
      paymentMethodId: PaymentProviderId.optional(),
      termsAccepted,
      expectedTotal,
    })
    .refine((body) => body.paymentSessionId === undefined || body.paymentMethodId === undefined, {
      error: 'Give a payment session or a payment method, not both.',
    })
    .meta({ id: 'CompleteCheckoutBody' }),
  responses: {
    200: z
      .object({
        status: z.enum(['completed', 'pending']),
        order: PlacedOrder.nullable().meta({ description: '`null` while `pending`.' }),
      })
      .meta({ id: 'CheckoutCompletion' }),
    ...refusals,
    402: Problem,
    409: Problem,
    422: Problem,
    503: Problem,
  },
});

/** Not part of `STOREFRONT_ROUTES`: nothing of a checkout is kept by a shared cache. */
export const CHECKOUT_ROUTES = Object.freeze([
  listCheckoutPaymentMethods,
  createPaymentSession,
  completeCheckout,
] as const);

const OrderLineView = z
  .object({
    variantId: VariantId.nullable()
      .default(null)
      .meta({ description: 'What was bought; it may be for sale no more.' }),
    title: z.string(),
    variantTitle: z.string(),
    quantity: z.int().positive(),
    properties: z.array(CartProperty),
    image: StorefrontImage.nullable(),
    unitPrice: Money,
    subtotal: Money,
    discount: Money,
    total: Money,
  })
  .meta({ id: 'StorefrontOrderLine' });

export const StorefrontOrder = z
  .object({
    name: z.string(),
    placedAt: Timestamp,
    status: z.enum(['open', 'archived', 'cancelled']),
    financialStatus: z.enum([
      'pending',
      'authorized',
      'paid',
      'partially_refunded',
      'refunded',
      'voided',
    ]),
    fulfillmentStatus: z.enum(['unfulfilled', 'partially_fulfilled', 'fulfilled', 'not_required']),
    test: z.boolean(),
    email: z.string(),
    phone: z.string(),
    note: z.string(),
    lines: z.array(OrderLineView),
    discounts: z.array(z.object({ code: z.string().nullable(), title: z.string(), amount: Money })),
    shipping: z
      .object({
        title: z.string(),
        amount: Money,
        method: z.enum(DELIVERY_METHODS).default('shipping'),
        instructions: z.string().default(''),
      })
      .nullable()
      .meta({ description: '`null` when nothing ships.' }),
    taxes: z
      .array(z.object({ title: z.string(), rate: z.string(), amount: Money }))
      .meta({ description: 'By rate, over the whole order.' }),
    totals: z.object({
      subtotal: Money,
      discountTotal: Money,
      shippingTotal: Money,
      taxTotal: Money,
      total: Money,
      refunded: Money,
      taxesIncluded: z.boolean(),
    }),
    fulfillments: z
      .array(
        z.object({
          shippedAt: Timestamp,
          trackingCompany: z.string(),
          trackingNumber: z.string(),
          trackingUrl: z.string().meta({ description: 'An `http` or `https` address, or empty.' }),
          lines: z.array(
            z.object({
              title: z.string(),
              variantTitle: z.string(),
              quantity: z.int().positive(),
            }),
          ),
        }),
      )
      .meta({ description: 'What was sent, the oldest first (CHK-007).' }),
    shippingAddress: CheckoutAddress.nullable(),
    billingAddress: CheckoutAddress.nullable().meta({
      description: '`null` when it is the shipping address.',
    }),
    payment: z
      .object({
        name: z.string(),
        instructions: z.string().meta({ description: 'What is left to do to pay; may be empty.' }),
      })
      .nullable()
      .meta({ description: '`null` when there was nothing to pay.' }),
  })
  .meta({ id: 'StorefrontOrder', description: 'An order as its shopper sees it.' });

export const getStorefrontOrder = defineRoute({
  operationId: 'getStorefrontOrder',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/orders/{orderToken}',
  summary: 'Get an order by the token of its status page',
  description:
    'As it was placed, with what became of it. A token of no order of this store answers 404.',
  tags: ['Orders'],
  params: z.object({ orderToken: z.string().min(1).max(100) }),
  responses: { 200: StorefrontOrder, ...refusals },
});

export const STOREFRONT_ORDER_ROUTES = Object.freeze([getStorefrontOrder] as const);

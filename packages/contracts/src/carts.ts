// The Storefront API's cart routes (P4-WP2; API design §10.3; commerce flows §3; CRT-001, CRT-003,
// CRT-005). A cart is created without signing in and answers its token once; every other route
// names the cart in its path and proves it with the token in `X-Cart-Token`. A cart that does not
// exist, has expired, belongs to another store or is not proved by its token answers 404, all
// alike. Every answer is the whole cart, recalculated from live prices and stock by the one totals
// engine (`@sb/pricing`), with what changed since the shopper last saw it. Nothing is cacheable.
import { z } from 'zod';

import { EmailAddress } from './auth.ts';
import { VariantId } from './catalog.ts';
import { CheckoutAddress } from './checkout-address.ts';
import { CUSTOMER_PHONE_MAX_LENGTH, CustomerPhone } from './customers.ts';
import { DISCOUNT_CODE_MAX_LENGTH } from './discount-code.ts';
import { DISCOUNT_REFUSALS } from './discounts.ts';
import { typeIdSchema } from './ids.ts';
import { DELIVERY_METHODS } from './delivery-methods.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { Money, StorefrontImage } from './storefront.ts';

const tags = ['Cart'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const CartId = typeIdSchema('cart');
export const CartLineId = typeIdSchema('cartLine');

/** The most lines a cart holds (NFR: lines per cart). */
export const CART_LINES_MAX = 100;
/** The most units of one line. */
export const CART_LINE_QUANTITY_MAX = 9_999;
/** The most properties of a line, and attributes of a cart. */
export const CART_PROPERTIES_MAX = 20;
export const CART_PROPERTY_NAME_MAX_LENGTH = 100;
export const CART_PROPERTY_VALUE_MAX_LENGTH = 500;
export const CART_NOTE_MAX_LENGTH = 5_000;
/** A cart token: 32 random bytes in base64url. */
export const CART_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const CartProperty = z
  .object({
    name: z.string().trim().min(1).max(CART_PROPERTY_NAME_MAX_LENGTH),
    value: z.string().max(CART_PROPERTY_VALUE_MAX_LENGTH),
  })
  .meta({ id: 'CartProperty', description: 'A name and a value, such as an engraving’s text.' });

/** Properties with distinct names, in the order given. */
const properties = z
  .array(CartProperty)
  .max(CART_PROPERTIES_MAX)
  .refine((list) => new Set(list.map(({ name }) => name)).size === list.length, {
    error: 'Each name may appear once.',
  });

const quantity = z.int().min(1).max(CART_LINE_QUANTITY_MAX);

export const CartLineInput = z
  .object({
    variantId: VariantId,
    quantity,
    properties: properties.default([]).meta({
      description: 'A line with the same variant and the same properties gains the quantity.',
    }),
  })
  .meta({ id: 'CartLineInput' });

const note = z
  .string()
  .max(CART_NOTE_MAX_LENGTH)
  .nullable()
  .meta({ description: 'For the merchant, shown on the order.' });

export const CartLineAvailability = z
  .object({
    available: z.boolean().meta({
      description:
        'Whether the line can be bought as it is. A line that cannot must be removed ' +
        'or reduced before checkout.',
    }),
    reason: z
      .enum(['unavailable', 'insufficient_stock'])
      .nullable()
      .meta({
        description:
          '`unavailable`: the product is no longer sold; `insufficient_stock`: fewer units are ' +
          'available than the line has. `null` when available.',
      }),
    quantityAvailable: z.int().nullable().meta({
      description: 'How many units can be bought; `null` when there is no limit.',
    }),
  })
  .meta({ id: 'CartLineAvailability' });

export const CartLine = z
  .object({
    id: CartLineId,
    quantity: z.int().positive(),
    properties: z.array(CartProperty),
    variantId: VariantId,
    productHandle: z.string().nullable().meta({ description: '`null` once no longer sold.' }),
    productTitle: z.string(),
    variantTitle: z.string(),
    sku: z.string().nullable(),
    options: z.array(z.string()).meta({ description: 'One value per option, in their order.' }),
    image: StorefrontImage.nullable(),
    unitPrice: Money,
    compareAtPrice: Money.nullable(),
    subtotal: Money.meta({ description: 'Unit price × quantity.' }),
    discount: Money,
    total: Money,
    availability: CartLineAvailability,
    isCustom: z.boolean().default(false).meta({
      description: 'An item the store wrote itself: `variantId` then names nothing.',
    }),
  })
  .meta({ id: 'CartLine' });

export const CartNotice = z
  .discriminatedUnion('code', [
    z.object({
      code: z.literal('price_changed'),
      lineId: CartLineId,
      previousPrice: Money,
      price: Money,
    }),
    z.object({
      code: z.literal('availability_changed'),
      lineId: CartLineId,
      availability: CartLineAvailability,
    }),
  ])
  .meta({
    id: 'CartNotice',
    description:
      'What changed since the shopper last saw the cart (CRT-003). Each notice is answered once.',
  });

export const CartDiscount = z
  .object({
    code: z.string().meta({ description: 'As the merchant writes it.' }),
    title: z.string().meta({ description: 'What the shopper reads beside it; may be empty.' }),
    kind: z.enum(['percentage', 'fixed_amount', 'free_shipping', 'buy_x_get_y']).nullable().meta({
      description: '`null` once the discount is gone.',
    }),
    applicable: z.boolean().meta({
      description:
        'Whether it applies to the cart as it is. One that does not takes nothing off, and applies ' +
        'again once the cart fulfils its conditions.',
    }),
    reason: z
      .enum(DISCOUNT_REFUSALS)
      .nullable()
      .meta({ description: 'Why it does not apply; `null` when it does.' }),
    minimumSubtotal: Money.nullable().meta({ description: 'With the reason `minimum_subtotal`.' }),
    minimumQuantity: z.int().positive().nullable().meta({
      description: 'With the reason `minimum_quantity`.',
    }),
    amount: Money.meta({
      description:
        'What it takes off. Free shipping takes nothing before a shipping rate is chosen.',
    }),
  })
  .meta({ id: 'CartDiscount' });

const AutomaticCartDiscount = z
  .object({
    title: z.string(),
    kind: z.enum(['percentage', 'fixed_amount', 'free_shipping', 'buy_x_get_y']),
    amount: Money.meta({ description: 'What it takes off; see `CartDiscount.amount`.' }),
  })
  .meta({ id: 'AutomaticCartDiscount' });

const phone = CustomerPhone.meta({
  description: `At most ${String(CUSTOMER_PHONE_MAX_LENGTH)} characters; empty when not given.`,
});
const shippingAddress = CheckoutAddress.nullable();
const billingAddress = CheckoutAddress.nullable().meta({
  description: '`null`: the shipping address.',
});
const marketingOptIn = z.boolean().meta({
  description: 'Whether the shopper asked for marketing email. Kept when the order is placed.',
});

export const CartShippingRate = z
  .object({
    code: z.string(),
    name: z.string(),
    amount: Money,
    deliveryEstimate: z.string(),
    method: z.enum(DELIVERY_METHODS).default('shipping'),
  })
  .meta({ id: 'CartShippingRate', description: 'The rate chosen, at its price now.' });

export const CartTotals = z
  .object({
    subtotal: Money,
    discountTotal: Money,
    shippingTotal: Money.nullable().meta({ description: '`null` until a rate is chosen.' }),
    taxTotal: Money,
    total: Money,
    taxesIncluded: z.boolean(),
    calculationVersion: z.int().positive(),
  })
  .meta({ id: 'CartTotals' });

export const Cart = z
  .object({
    id: CartId,
    status: z.enum(['active', 'locked', 'completed']),
    isPrepared: z
      .boolean()
      .default(false)
      .meta({
        description:
          'Put together by the store for its customer (ORD-008): its lines and discounts cannot ' +
          'change, only the contact, the addresses and the shipping.',
      }),
    currency: z.string(),
    note,
    attributes: z.array(CartProperty),
    lines: z.array(CartLine).meta({ description: 'In the order they were added.' }),
    itemCount: z.int().nonnegative().meta({ description: 'The units of every line.' }),
    email: z.string().nullable().meta({ description: 'Once the checkout asked for it.' }),
    phone,
    shippingAddress,
    billingAddress,
    marketingOptIn,
    requiresShipping: z.boolean().meta({ description: 'Whether anything in it ships.' }),
    shippingRate: CartShippingRate.nullable(),
    discounts: z.array(CartDiscount).meta({ description: 'The code applied; at most one.' }),
    automaticDiscounts: z.array(AutomaticCartDiscount).meta({
      description: 'Those that apply without a code (DSC-003).',
    }),
    totals: CartTotals,
    notices: z.array(CartNotice),
    checkoutReady: z.boolean().meta({
      description: 'It has lines and every one can be bought.',
    }),
    version: z.int().positive(),
    updatedAt: Timestamp,
    expiresAt: Timestamp.meta({ description: 'Moved on by every visit.' }),
  })
  .meta({ id: 'Cart' });

export const CreatedCart = Cart.extend({
  token: z.string().regex(CART_TOKEN_PATTERN).meta({
    description: 'Proves the cart in `X-Cart-Token`. Answered once: keep it.',
  }),
}).meta({ id: 'CreatedCart' });

/** Of every cart route: no store credential; a store out of service; no such cart. */
const refusals = { 401: Problem, 403: Problem, 404: Problem };

const CARTS_PATH = '/storefront/v1/carts';
const CART_PATH = `${CARTS_PATH}/{cartId}`;

const cartParams = z.object({ cartId: CartId });
const lineParams = z.object({ cartId: CartId, lineId: CartLineId });

export const createCart = defineRoute({
  operationId: 'createCart',
  surface: 'storefront',
  method: 'POST',
  path: CARTS_PATH,
  summary: 'Create a cart',
  description:
    'Without signing in. Answers the cart with its token, which every other cart route needs. ' +
    '409 `insufficient_stock` when a line asks more than is available of a variant that stops ' +
    'selling; 422 when a variant cannot be bought.',
  tags,
  body: z
    .object({
      lines: z.array(CartLineInput).max(CART_LINES_MAX).default([]),
      note: note.optional(),
      attributes: properties.optional(),
    })
    .meta({ id: 'CreateCartBody' }),
  responses: { 201: CreatedCart, ...refusals, 409: Problem, 422: Problem },
});

export const getCart = defineRoute({
  operationId: 'getCart',
  surface: 'storefront',
  method: 'GET',
  path: CART_PATH,
  summary: 'Get a cart',
  description: 'Recalculated from live prices and stock, with what changed since the last visit.',
  tags,
  cartToken: true,
  params: cartParams,
  responses: { 200: Cart, ...refusals },
});

export const updateCart = defineRoute({
  operationId: 'updateCart',
  surface: 'storefront',
  method: 'PATCH',
  path: CART_PATH,
  summary: 'Change a cart’s contact, addresses, note or attributes',
  description:
    'What is left out stays as it is; an address and the attributes are replaced as a whole. A ' +
    'cart being paid for gives its payment up first, as with every change. A completed cart ' +
    'answers 409.',
  tags,
  cartToken: true,
  params: cartParams,
  body: z
    .object({
      note: note.optional(),
      attributes: properties.optional(),
      email: EmailAddress.optional(),
      phone: phone.optional(),
      shippingAddress: shippingAddress.optional(),
      billingAddress: billingAddress.optional(),
      marketingOptIn: marketingOptIn.optional(),
    })
    .meta({ id: 'UpdateCartBody' }),
  responses: { 200: Cart, ...refusals, 409: Problem, 422: Problem },
});

export const addCartLine = defineRoute({
  operationId: 'addCartLine',
  surface: 'storefront',
  method: 'POST',
  path: `${CART_PATH}/lines`,
  summary: 'Add a line',
  description:
    'A line with the same variant and properties gains the quantity. 409 `insufficient_stock` ' +
    'when the line would hold more than is available of a variant that stops selling, with ' +
    '`meta.available`; 422 when the variant cannot be bought or the cart is full.',
  tags,
  cartToken: true,
  params: cartParams,
  body: CartLineInput,
  responses: { 200: Cart, ...refusals, 409: Problem, 422: Problem },
});

export const updateCartLine = defineRoute({
  operationId: 'updateCartLine',
  surface: 'storefront',
  method: 'PATCH',
  path: `${CART_PATH}/lines/{lineId}`,
  summary: 'Change a line',
  description:
    'Its quantity or its properties. A larger quantity is checked as an added line is; a smaller ' +
    'one is always accepted.',
  tags,
  cartToken: true,
  params: lineParams,
  body: z
    .object({ quantity: quantity.optional(), properties: properties.optional() })
    .meta({ id: 'UpdateCartLineBody' }),
  responses: { 200: Cart, ...refusals, 409: Problem, 422: Problem },
});

export const removeCartLine = defineRoute({
  operationId: 'removeCartLine',
  surface: 'storefront',
  method: 'DELETE',
  path: `${CART_PATH}/lines/{lineId}`,
  summary: 'Remove a line',
  description: 'Answers the cart without it.',
  tags,
  cartToken: true,
  params: lineParams,
  responses: { 200: Cart, ...refusals, 409: Problem },
});

const DISCOUNT_CODES_PATH = `${CART_PATH}/discount-codes`;
const enteredCode = z.string().trim().min(1).max(DISCOUNT_CODE_MAX_LENGTH);

export const applyCartDiscountCode = defineRoute({
  operationId: 'applyCartDiscountCode',
  surface: 'storefront',
  method: 'POST',
  path: DISCOUNT_CODES_PATH,
  summary: 'Apply a discount code',
  description:
    'In any case. It takes the place of the code the cart has. 422 `discount_not_applicable` when ' +
    'it does not apply, with the reason in `meta.reason` (see `CartDiscount.reason`) and, for a ' +
    'minimum, `meta.minimumAmount` or `meta.minimumQuantity`; the cart is then unchanged.',
  tags,
  cartToken: true,
  params: cartParams,
  body: z.object({ code: enteredCode }).meta({ id: 'ApplyCartDiscountCodeBody' }),
  responses: { 200: Cart, ...refusals, 409: Problem, 422: Problem },
});

export const removeCartDiscountCode = defineRoute({
  operationId: 'removeCartDiscountCode',
  surface: 'storefront',
  method: 'DELETE',
  path: `${DISCOUNT_CODES_PATH}/{code}`,
  summary: 'Remove a discount code',
  description: 'Answers the cart without it, also when it was not there.',
  tags,
  cartToken: true,
  params: z.object({ cartId: CartId, code: enteredCode }),
  responses: { 200: Cart, ...refusals, 409: Problem },
});

export const claimCart = defineRoute({
  operationId: 'claimCart',
  surface: 'storefront',
  method: 'POST',
  path: `${CARTS_PATH}/claim`,
  summary: 'Make a cart the signed-in customer’s',
  description:
    'Merges the cart of this device, named by its identifier and token, with the cart the customer ' +
    'left on another (CRT-004): lines of the same variant and properties hold the larger of the ' +
    'two quantities, and the others are added. Answers the one cart with a new token; an earlier ' +
    'token of it stops working, and the device that held it claims again. 404 when the customer ' +
    'has no cart and none, or one that is gone, was named.',
  tags,
  customerToken: true,
  idempotency: 'never',
  body: z
    .object({
      cart: z
        .object({ id: CartId, token: z.string().regex(CART_TOKEN_PATTERN) })
        .nullable()
        .default(null)
        .meta({ description: 'The cart of this device; `null` without one.' }),
    })
    .meta({ id: 'ClaimCartBody' }),
  responses: { 200: CreatedCart, ...refusals },
});

/** Not part of `STOREFRONT_ROUTES`: a cart's answers are never kept by a shared cache. */
export const CART_ROUTES = Object.freeze([
  createCart,
  getCart,
  updateCart,
  addCartLine,
  updateCartLine,
  removeCartLine,
  applyCartDiscountCode,
  removeCartDiscountCode,
  claimCart,
] as const);

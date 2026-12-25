// Draft orders (P6-WP7; ORD-008; API design §10.2): what staff put together for a customer, with
// items of the catalog or of their own, at prices of their own, and a link the customer pays at. The
// link opens the store's checkout; what is paid there, or completed by staff, becomes an order.
import { z } from 'zod';

import {
  CART_LINES_MAX,
  CART_LINE_QUANTITY_MAX,
  CART_NOTE_MAX_LENGTH,
  CartTotals,
} from './carts.ts';
import { Price } from './catalog.ts';
import { CheckoutAddress } from './checkout-address.ts';
import { OrderId } from './checkout.ts';
import { CustomerId, CustomerPhone } from './customers.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { Money, StorefrontImage } from './storefront.ts';
import { StoreId } from './tenancy.ts';

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

const DraftOrderId = typeIdSchema('draftOrder');
export const DRAFT_ORDER_STATUSES = ['open', 'sent', 'completed'] as const;
export const DRAFT_TITLE_MAX_LENGTH = 255;
export const DRAFT_MESSAGE_MAX_LENGTH = 2_000;
export const DRAFT_PAYMENT_NAME_MAX_LENGTH = 60;

const title = z.string().trim().min(1).max(DRAFT_TITLE_MAX_LENGTH);

const DraftOrderLineInput = z
  .object({
    variantId: typeIdSchema('variant').nullable().default(null).meta({
      description: 'A variant shoppers can buy; `null` for an item of your own.',
    }),
    title: title.nullable().default(null).meta({ description: 'Of an item of your own.' }),
    quantity: z.int().min(1).max(CART_LINE_QUANTITY_MAX),
    price: Price.nullable().default(null).meta({
      description:
        'For one unit; `null` for the catalog’s price, which an item of your own has not.',
    }),
    taxable: z.boolean().default(true).meta({ description: 'Of an item of your own.' }),
    requiresShipping: z.boolean().default(true).meta({ description: 'Of an item of your own.' }),
  })
  .refine((line) => (line.variantId === null) !== (line.title === null), {
    path: ['title'],
    error: 'Name a variant or an item of your own.',
  })
  .refine((line) => line.variantId !== null || line.price !== null, {
    path: ['price'],
    error: 'An item of your own needs a price.',
  })
  .meta({ id: 'DraftOrderLineInput' });

export const DraftOrderInput = z
  .object({
    customerId: CustomerId.nullable().default(null).meta({
      description: 'Whose order it will be; found or made by the email when `null`.',
    }),
    email: z
      .union([z.literal(''), z.email().max(254)])
      .default('')
      .meta({
        description: 'Needed to send the link or to complete it.',
      }),
    phone: CustomerPhone.default(''),
    shippingAddress: CheckoutAddress.nullable().default(null).meta({
      description: 'The customer can enter it themselves.',
    }),
    billingAddress: CheckoutAddress.nullable().default(null),
    note: z.string().max(CART_NOTE_MAX_LENGTH).default(''),
    lines: z.array(DraftOrderLineInput).min(1).max(CART_LINES_MAX),
    shipping: z.object({ name: title, price: Price }).nullable().default(null).meta({
      description: 'Agreed with the customer; `null` to offer them the store’s own rates.',
    }),
  })
  .meta({ id: 'DraftOrderInput' });

const DraftOrderLine = z
  .object({
    id: typeIdSchema('cartLine'),
    variantId: typeIdSchema('variant').nullable(),
    title: z.string(),
    variantTitle: z.string(),
    sku: z.string().nullable(),
    image: StorefrontImage.nullable(),
    quantity: z.int().positive(),
    price: Money,
    hasOwnPrice: z.boolean().meta({ description: 'Whether staff set it.' }),
    taxable: z.boolean(),
    requiresShipping: z.boolean(),
    total: Money,
    isAvailable: z.boolean().meta({ description: 'Whether that many can be bought now.' }),
  })
  .meta({ id: 'DraftOrderLine' });

const summaryFields = {
  id: DraftOrderId,
  name: z.string().meta({ examples: ['#D12'] }),
  status: z.enum(DRAFT_ORDER_STATUSES).meta({
    description: '`sent` once its link was emailed; `completed` once it is an order.',
  }),
  email: z.string(),
  customerName: z.string(),
  itemCount: z.int().nonnegative(),
  total: Money.meta({ description: 'When it was last saved.' }),
  order: z.object({ id: OrderId, name: z.string() }).nullable(),
  version: z.int().positive(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
};

export const DraftOrderSummary = z.object(summaryFields).meta({ id: 'DraftOrderSummary' });

export const DraftOrder = z
  .object({
    ...summaryFields,
    customerId: CustomerId.nullable(),
    phone: z.string(),
    shippingAddress: CheckoutAddress.nullable(),
    billingAddress: CheckoutAddress.nullable(),
    note: z.string(),
    lines: z.array(DraftOrderLine),
    shipping: z.object({ name: z.string(), price: Money }).nullable(),
    totals: CartTotals.meta({ description: 'As the customer would pay them now.' }),
    message: z.string(),
    sentAt: Timestamp.nullable(),
    openedAt: Timestamp.nullable().meta({ description: 'When the link was first opened.' }),
    paymentUrl: z.url().nullable().meta({
      description: 'Where the customer pays. Whoever has it sees the order; `null` once completed.',
    }),
  })
  .meta({ id: 'DraftOrder' });

const tags = ['Orders'];
const storeParams = z.object({ storeId: StoreId });
const draftParams = z.object({ storeId: StoreId, draftOrderId: DraftOrderId });
const DRAFTS_PATH = '/admin/v1/stores/{storeId}/draft-orders';
const DRAFT_PATH = `${DRAFTS_PATH}/{draftOrderId}`;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listDraftOrders = defineRoute({
  operationId: 'listDraftOrders',
  surface: 'admin',
  method: 'GET',
  path: DRAFTS_PATH,
  summary: 'List draft orders',
  description: 'The newest first. `q` finds a part of the number, the email or the name.',
  tags,
  permission: 'orders:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    q: searchParam,
    status: z.enum(DRAFT_ORDER_STATUSES).optional(),
  }),
  responses: { 200: listOf(DraftOrderSummary), ...refusals, 422: Problem },
});

export const createDraftOrder = defineRoute({
  operationId: 'createDraftOrder',
  surface: 'admin',
  method: 'POST',
  path: DRAFTS_PATH,
  summary: 'Create a draft order',
  description: 'Holds no stock: that happens when the customer pays.',
  tags,
  permission: 'orders:write',
  audit: 'draft_order.created',
  params: storeParams,
  body: DraftOrderInput,
  responses: { 201: DraftOrder, ...refusals, 422: Problem },
});

export const getDraftOrder = defineRoute({
  operationId: 'getDraftOrder',
  surface: 'admin',
  method: 'GET',
  path: DRAFT_PATH,
  summary: 'Get a draft order',
  tags,
  permission: 'orders:read',
  versioned: true,
  params: draftParams,
  responses: { 200: DraftOrder, ...refusals },
});

export const replaceDraftOrder = defineRoute({
  operationId: 'replaceDraftOrder',
  surface: 'admin',
  method: 'PUT',
  path: DRAFT_PATH,
  summary: 'Change a draft order',
  description:
    'Replaces all of it. 409 while its customer is paying for it, and once it is completed.',
  tags,
  permission: 'orders:write',
  audit: 'draft_order.updated',
  versioned: true,
  params: draftParams,
  body: DraftOrderInput,
  responses: {
    200: DraftOrder,
    ...refusals,
    409: Problem,
    412: versionConflictOf(DraftOrder),
    422: Problem,
  },
});

export const deleteDraftOrder = defineRoute({
  operationId: 'deleteDraftOrder',
  surface: 'admin',
  method: 'DELETE',
  path: DRAFT_PATH,
  summary: 'Delete a draft order',
  description: 'Its link leads nowhere from then on. 409 while it is being paid for.',
  tags,
  permission: 'orders:write',
  audit: 'draft_order.deleted',
  params: draftParams,
  responses: { 204: null, ...refusals, 409: Problem },
});

export const sendDraftOrder = defineRoute({
  operationId: 'sendDraftOrder',
  surface: 'admin',
  method: 'POST',
  path: `${DRAFT_PATH}/send`,
  summary: 'Email the payment link of a draft order',
  description: 'To the email address of the draft. Again, it is sent again.',
  tags,
  permission: 'orders:write',
  audit: 'draft_order.sent',
  idempotency: 'required',
  params: draftParams,
  body: z
    .object({ message: z.string().trim().max(DRAFT_MESSAGE_MAX_LENGTH).default('') })
    .meta({ id: 'SendDraftOrderBody' }),
  responses: { 200: DraftOrder, ...refusals, 409: Problem, 422: Problem },
});

export const completeDraftOrder = defineRoute({
  operationId: 'completeDraftOrder',
  surface: 'admin',
  method: 'POST',
  path: `${DRAFT_PATH}/complete`,
  summary: 'Make an order of a draft',
  description:
    'For what is paid outside the platform, now (`paid`) or later. Needs an email address, and ' +
    'an address and a shipping price when something ships.',
  tags,
  permission: 'orders:write',
  audit: 'draft_order.completed',
  idempotency: 'required',
  params: draftParams,
  body: z
    .object({
      paid: z.boolean(),
      paymentName: z.string().trim().min(1).max(DRAFT_PAYMENT_NAME_MAX_LENGTH).meta({
        description: 'How it is paid, as the customer reads it.',
      }),
    })
    .meta({ id: 'CompleteDraftOrderBody' }),
  responses: { 200: DraftOrder, ...refusals, 409: Problem, 422: Problem },
});

export const DRAFT_ORDER_ROUTES = Object.freeze([
  listDraftOrders,
  createDraftOrder,
  getDraftOrder,
  replaceDraftOrder,
  deleteDraftOrder,
  sendDraftOrder,
  completeDraftOrder,
] as const);

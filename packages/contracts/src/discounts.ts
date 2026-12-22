// Discount codes in the Admin API (P4-WP5; API design §10.2; DSC-001, DSC-002; commerce flows §9). A
// discount takes a percentage or a fixed amount off the whole order or off chosen products or
// collections, or makes shipping free. It applies between two moments, from a value or a number of
// items on, and as often as its limits allow. The cart applies a code (`carts.ts`).
import { z } from 'zod';

import { Price, ProductId } from './catalog.ts';
import { CollectionId } from './collections.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Discounts'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const DiscountId = typeIdSchema('discount');

export const DISCOUNT_CODE_MAX_LENGTH = 50;
export const DISCOUNT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const DISCOUNT_TITLE_MAX_LENGTH = 100;
/** The most products or collections one discount names. */
export const DISCOUNT_TARGETS_MAX = 100;
export const DISCOUNT_COUNT_MAX = 1_000_000_000;
export const DISCOUNT_STATES = ['active', 'scheduled', 'expired', 'disabled'] as const;
/** Why a discount does not apply to a cart, most fundamental first. */
export const DISCOUNT_REFUSALS = [
  'not_found',
  'not_active',
  'not_started',
  'expired',
  'usage_limit_reached',
  'customer_limit_reached',
  'no_eligible_items',
  'minimum_subtotal',
  'minimum_quantity',
] as const;

const PositivePrice = z
  .object({ amount: Price.shape.amount.min(1) })
  .meta({ id: 'PositivePrice', description: 'Minor units of the store’s currency, above zero.' });

export const DiscountValue = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('percentage'),
      percentageBps: z
        .int()
        .min(1)
        .max(10_000)
        .meta({ description: 'Basis points: 1,000 is 10%.' }),
    }),
    z.strictObject({ kind: z.literal('fixed_amount'), amount: PositivePrice }),
    z.strictObject({ kind: z.literal('free_shipping') }),
  ])
  .meta({ id: 'DiscountValue' });

const distinct = (ids: readonly string[]) => new Set(ids).size === ids.length;
const once = { error: 'Each may be chosen once.' };

export const DiscountTargetInput = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('order') }),
    z.strictObject({
      type: z.literal('products'),
      ids: z.array(ProductId).min(1).max(DISCOUNT_TARGETS_MAX).refine(distinct, once),
    }),
    z.strictObject({
      type: z.literal('collections'),
      ids: z.array(CollectionId).min(1).max(DISCOUNT_TARGETS_MAX).refine(distinct, once),
    }),
  ])
  .meta({
    id: 'DiscountTargetInput',
    description: 'What the discount reduces. Free shipping takes `order`.',
  });

const targetTitle = z
  .string()
  .nullable()
  .meta({ description: '`null` once it is deleted: the discount then no longer finds it.' });

export const DiscountTarget = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('order') }),
    z.object({
      type: z.literal('products'),
      items: z.array(z.object({ id: ProductId, title: targetTitle })),
    }),
    z.object({
      type: z.literal('collections'),
      items: z.array(z.object({ id: CollectionId, title: targetTitle })),
    }),
  ])
  .meta({ id: 'DiscountTarget' });

const count = z.int().min(1).max(DISCOUNT_COUNT_MAX);

const editable = {
  code: z
    .string()
    .trim()
    .min(1)
    .max(DISCOUNT_CODE_MAX_LENGTH)
    .regex(DISCOUNT_CODE_PATTERN, { error: 'Use letters, digits, hyphens and underscores.' })
    .meta({ description: 'What the shopper enters, in upper or lower case. Once per store.' }),
  title: z.string().trim().max(DISCOUNT_TITLE_MAX_LENGTH).meta({
    description: 'What shoppers read beside the code, such as `Summer sale`; may be empty.',
  }),
  value: DiscountValue,
  minSubtotal: PositivePrice.nullable().meta({
    description: 'It applies from this value of the cart’s items on, before discounts.',
  }),
  minQuantity: count.nullable().meta({ description: 'It applies from this many items on.' }),
  usageLimit: count.nullable().meta({ description: 'How often it can be used in all.' }),
  usageLimitPerCustomer: count.nullable().meta({
    description: 'How often one customer can use it, by account and by email.',
  }),
  startsAt: Timestamp,
  endsAt: Timestamp.nullable().meta({ description: 'The first moment it no longer applies.' }),
  enabled: z.boolean().meta({ description: 'Turns the code off without deleting it.' }),
};

export const Discount = z
  .object({
    id: DiscountId,
    ...editable,
    code: z.string(),
    target: DiscountTarget,
    state: z.enum(DISCOUNT_STATES).meta({
      description:
        '`disabled` when turned off, otherwise by its dates at the time of the answer. An `active` ' +
        'discount may still have reached its usage limit.',
    }),
    currency: z.string().meta({ description: 'Of every amount: the store’s.' }),
    usedCount: z.int().nonnegative().meta({
      description: 'Orders that used it, and carts being paid for with it.',
    }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    version: z.int().positive(),
  })
  .meta({ id: 'Discount' });

const storeParams = z.object({ storeId: StoreId });
const discountParams = z.object({ storeId: StoreId, discountId: DiscountId });
const DISCOUNTS_PATH = '/admin/v1/stores/{storeId}/discounts';
const DISCOUNT_PATH = `${DISCOUNTS_PATH}/{discountId}`;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listDiscounts = defineRoute({
  operationId: 'listDiscounts',
  surface: 'admin',
  method: 'GET',
  path: DISCOUNTS_PATH,
  summary: 'List discounts',
  tags,
  permission: 'discounts:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['createdAt', 'updatedAt'], '-createdAt'),
    q: searchParam.meta({ description: 'Part of the code or title.' }),
    state: z.enum(DISCOUNT_STATES).optional(),
  }),
  responses: { 200: listOf(Discount), ...refusals, 422: Problem },
});

export const createDiscount = defineRoute({
  operationId: 'createDiscount',
  surface: 'admin',
  method: 'POST',
  path: DISCOUNTS_PATH,
  summary: 'Create a discount code',
  description: '409 when the store has a discount with this code.',
  tags,
  permission: 'discounts:write',
  audit: 'discount.created',
  params: storeParams,
  body: z
    .object({
      ...editable,
      title: editable.title.default(''),
      target: DiscountTargetInput.default({ type: 'order' }),
      minSubtotal: editable.minSubtotal.default(null),
      minQuantity: editable.minQuantity.default(null),
      usageLimit: editable.usageLimit.default(null),
      usageLimitPerCustomer: editable.usageLimitPerCustomer.default(null),
      startsAt: Timestamp.optional().meta({ description: 'At once when left out.' }),
      endsAt: editable.endsAt.default(null),
      enabled: editable.enabled.default(true),
    })
    .meta({ id: 'CreateDiscountBody' }),
  responses: { 201: Discount, ...refusals, 409: Problem, 422: Problem },
});

export const getDiscount = defineRoute({
  operationId: 'getDiscount',
  surface: 'admin',
  method: 'GET',
  path: DISCOUNT_PATH,
  summary: 'Get a discount',
  tags,
  permission: 'discounts:read',
  versioned: true,
  params: discountParams,
  responses: { 200: Discount, ...refusals },
});

export const updateDiscount = defineRoute({
  operationId: 'updateDiscount',
  surface: 'admin',
  method: 'PATCH',
  path: DISCOUNT_PATH,
  summary: 'Change a discount',
  description:
    'Omitted fields stay as they are. A limit below what is already used stops further uses and ' +
    'takes none back. Orders keep the discount they were placed with.',
  tags,
  permission: 'discounts:write',
  audit: 'discount.updated',
  versioned: true,
  params: discountParams,
  body: z
    .object({ ...editable, target: DiscountTargetInput })
    .partial()
    .meta({ id: 'UpdateDiscountBody' }),
  responses: {
    200: Discount,
    ...refusals,
    409: Problem,
    412: versionConflictOf(Discount),
    422: Problem,
  },
});

export const deleteDiscount = defineRoute({
  operationId: 'deleteDiscount',
  surface: 'admin',
  method: 'DELETE',
  path: DISCOUNT_PATH,
  summary: 'Delete a discount',
  description:
    'Needs `If-Match`. 409 when it has been used: turn it off instead, so that its uses stay known.',
  tags,
  permission: 'discounts:write',
  audit: 'discount.deleted',
  versioned: true,
  params: discountParams,
  responses: { 204: null, ...refusals, 409: Problem, 412: versionConflictOf(Discount) },
});

export const DISCOUNT_ROUTES = Object.freeze([
  listDiscounts,
  createDiscount,
  getDiscount,
  updateDiscount,
  deleteDiscount,
] as const);

// Discounts in the Admin API (P4-WP5, P6-WP2; API design §10.2; DSC-001 to DSC-006; commerce flows §9). A
// discount takes a percentage or a fixed amount off the whole order or off chosen products or
// collections, gives some units for others bought, or makes shipping free. It applies between two
// moments, from a value or a number of items on, as often as its limits allow, for everyone, some
// segments or some customers. One with a code applies when the shopper enters it (`carts.ts`), an
// automatic one by itself.
import { z } from 'zod';

import { Price, ProductId } from './catalog.ts';
import { CustomerId } from './customers.ts';
import { CollectionId } from './collections.ts';
import { DISCOUNT_CODE_MAX_LENGTH } from './discount-code.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { Money } from './storefront.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { SegmentId } from './segments.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Discounts'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const DiscountId = typeIdSchema('discount');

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
  'sign_in_needed',
  'not_eligible',
  'no_eligible_items',
  'minimum_subtotal',
  'minimum_quantity',
  'items_missing',
  'not_combinable',
  'better_discount',
] as const;
/** What a discount can combine with, by where it applies (DSC-005). */
export const DISCOUNT_CLASSES = ['product', 'order', 'shipping'] as const;
/** The most automatic discounts a store has turned on: every cart is tried with each. */
export const AUTOMATIC_DISCOUNTS_MAX = 25;
export const DISCOUNT_PRIORITY_MAX = 1_000;
/** The most units "buy X, get Y" counts in one set. */
export const DISCOUNT_SET_MAX = 1_000;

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
const setSize = z.int().min(1).max(DISCOUNT_SET_MAX);
/**
 * "Buy X, get Y" (DSC-004), beside a percentage value: the percentage is off each unit got, and the
 * discount's `target` is what counts as bought.
 */
const offer = {
  buyQuantity: setSize,
  getQuantity: setSize,
  maxUsesPerOrder: setSize.nullable().meta({
    description: 'How many sets of one order it applies to; `null`: every set.',
  }),
};
const offerDescription =
  '"Buy X, get Y": the percentage of `value` is off the cheapest units among `get`, `getQuantity` ' +
  'for each `buyQuantity` units of `target`. A unit counts once. `null`: an ordinary discount.';

const BuyXGetY = z
  .object({ ...offer, get: DiscountTarget.meta({ description: 'What the units got are among.' }) })
  .meta({ id: 'BuyXGetY' });

const BuyXGetYInput = z
  .strictObject({
    ...offer,
    get: DiscountTargetInput,
    maxUsesPerOrder: offer.maxUsesPerOrder.default(null),
  })
  .meta({ id: 'BuyXGetYInput' });

const DiscountEligibilityInput = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('everyone') }),
    z.strictObject({
      type: z.literal('segments'),
      ids: z.array(SegmentId).min(1).max(DISCOUNT_TARGETS_MAX).refine(distinct, once),
    }),
    z.strictObject({
      type: z.literal('customers'),
      ids: z.array(CustomerId).min(1).max(DISCOUNT_TARGETS_MAX).refine(distinct, once),
    }),
  ])
  .meta({
    id: 'DiscountEligibilityInput',
    description:
      'Whom it is for. Segments and customers need the shopper to sign in: an email alone proves ' +
      'nobody.',
  });

const DiscountEligibility = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('everyone') }),
    z.object({
      type: z.literal('segments'),
      items: z.array(z.object({ id: SegmentId, title: z.string() })),
    }),
    z.object({
      type: z.literal('customers'),
      items: z.array(z.object({ id: CustomerId, title: z.string() })),
    }),
  ])
  .meta({ id: 'DiscountEligibility' });

const editable = {
  code: z
    .string()
    .trim()
    .min(1)
    .max(DISCOUNT_CODE_MAX_LENGTH)
    .regex(DISCOUNT_CODE_PATTERN, { error: 'Use letters, digits, hyphens and underscores.' })
    .or(z.literal(''))
    .meta({
      description:
        'What the shopper enters, in upper or lower case. Once per store. Empty for an automatic ' +
        'discount, which then needs a title.',
    }),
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
  enabled: z.boolean().meta({ description: 'Turns the discount off without deleting it.' }),
  priority: z
    .int()
    .min(0)
    .max(DISCOUNT_PRIORITY_MAX)
    .meta({
      description:
        'Of automatic discounts: they are tried from the lowest number on, and one that does not ' +
        'combine with those already applied is left out.',
    }),
  combinesWith: z
    .array(z.enum(DISCOUNT_CLASSES))
    .max(DISCOUNT_CLASSES.length)
    .refine(distinct, once)
    .meta({
      description:
        'The classes of discounts that may apply beside it: on products, on the order, on ' +
        'shipping. Two discounts combine when each allows the other’s class.',
    }),
};

const uniqueCodesDescription =
  'It has no code of its own: each code of its batches gives it once (`createDiscountCodes`).';

export const Discount = z
  .object({
    id: DiscountId,
    ...editable,
    code: z.string().meta({ description: 'Empty for an automatic discount.' }),
    automatic: z.boolean(),
    uniqueCodes: z.boolean().meta({ description: uniqueCodesDescription }),
    buyXGetY: BuyXGetY.nullable().meta({ description: offerDescription }),
    target: DiscountTarget,
    eligibility: DiscountEligibility,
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
    automatic: z.stringbool().optional().meta({ description: 'Only those, or only codes.' }),
  }),
  responses: { 200: listOf(Discount), ...refusals, 422: Problem },
});

export const createDiscount = defineRoute({
  operationId: 'createDiscount',
  surface: 'admin',
  method: 'POST',
  path: DISCOUNTS_PATH,
  summary: 'Create a discount',
  description:
    '409 when the store has a discount with this code, or as many automatic discounts turned on ' +
    'as it may have.',
  tags,
  permission: 'discounts:write',
  audit: 'discount.created',
  params: storeParams,
  body: z
    .object({
      ...editable,
      code: editable.code.default(''),
      title: editable.title.default(''),
      buyXGetY: BuyXGetYInput.nullable().default(null).meta({ description: offerDescription }),
      uniqueCodes: z
        .boolean()
        .default(false)
        .meta({
          description: `${uniqueCodesDescription} It then needs a title, and stays that way.`,
        }),
      priority: editable.priority.default(0),
      combinesWith: editable.combinesWith.default([]),
      eligibility: DiscountEligibilityInput.default({ type: 'everyone' }),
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
    .object({
      ...editable,
      buyXGetY: BuyXGetYInput.nullable(),
      target: DiscountTargetInput,
      eligibility: DiscountEligibilityInput,
    })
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

/** Of one batch, and of all batches of a discount. */
export const DISCOUNT_CODES_PER_BATCH_MAX = 5_000;
export const DISCOUNT_CODES_MAX = 100_000;
/** The random part of a code: no letter or digit that is easily taken for another. */
export const DISCOUNT_CODE_RANDOM_LENGTH = 10;

const DiscountCodeBatchId = typeIdSchema('discountCodeBatch');

export const DiscountCodeBatch = z
  .object({
    id: DiscountCodeBatchId,
    prefix: z.string(),
    codesCount: z.int().nonnegative(),
    usedCount: z.int().nonnegative(),
    createdAt: Timestamp,
  })
  .meta({ id: 'DiscountCodeBatch' });

const BATCHES_PATH = `${DISCOUNT_PATH}/code-batches`;
const batchParams = z.object({
  storeId: StoreId,
  discountId: DiscountId,
  batchId: DiscountCodeBatchId,
});

export const CreateDiscountCodesRequest = z
  .strictObject({
    quantity: z.int().min(1).max(DISCOUNT_CODES_PER_BATCH_MAX),
    prefix: z
      .string()
      .trim()
      .toUpperCase()
      .max(20)
      .regex(/^[A-Z0-9]*$/, { error: 'Use letters and digits.' })
      .default('')
      .meta({ description: 'What each code begins with, such as `WELCOME`; may be empty.' }),
  })
  .meta({ id: 'CreateDiscountCodesRequest' });

export const createDiscountCodes = defineRoute({
  operationId: 'createDiscountCodes',
  surface: 'admin',
  method: 'POST',
  path: BATCHES_PATH,
  summary: 'Generate unique discount codes',
  description:
    'Of a discount with `uniqueCodes`. Each code is random and works for one order. 409 for ' +
    `another discount, and beyond ${String(DISCOUNT_CODES_MAX)} codes of one discount.`,
  tags,
  permission: 'discounts:write',
  audit: 'discount.codes_generated',
  params: discountParams,
  body: CreateDiscountCodesRequest,
  responses: { 201: DiscountCodeBatch, ...refusals, 409: Problem, 422: Problem },
});

export const listDiscountCodeBatches = defineRoute({
  operationId: 'listDiscountCodeBatches',
  surface: 'admin',
  method: 'GET',
  path: BATCHES_PATH,
  summary: 'List the batches of unique codes of a discount',
  description: 'Newest first; all of them.',
  tags,
  permission: 'discounts:read',
  params: discountParams,
  responses: { 200: z.object({ data: z.array(DiscountCodeBatch) }), ...refusals },
});

export const listDiscountCodes = defineRoute({
  operationId: 'listDiscountCodes',
  surface: 'admin',
  method: 'GET',
  path: `${BATCHES_PATH}/{batchId}/codes`,
  summary: 'Get every code of a batch',
  description: 'Not paged: a batch has a limit.',
  tags,
  permission: 'discounts:read',
  params: batchParams,
  responses: {
    200: z.object({
      data: z.array(
        z.object({
          code: z.string(),
          used: z.boolean().meta({ description: 'By an order, or by a cart being paid for.' }),
        }),
      ),
    }),
    ...refusals,
  },
});

export const withdrawDiscountCodes = defineRoute({
  operationId: 'withdrawDiscountCodes',
  surface: 'admin',
  method: 'DELETE',
  path: `${BATCHES_PATH}/{batchId}`,
  summary: 'Withdraw the unused codes of a batch',
  description: 'They stop working for good. Codes that were used stay for their orders.',
  tags,
  permission: 'discounts:write',
  audit: 'discount.codes_withdrawn',
  params: batchParams,
  responses: { 204: null, ...refusals },
});

const Day = z.iso.date();

/** What a discount did in a period: from the orders that have it (DSC-006). */
export const DiscountUsage = z
  .object({
    discountId: DiscountId.nullable(),
    code: z.string().meta({ description: 'Empty for an automatic discount.' }),
    title: z.string(),
    ordersCount: z.int().nonnegative(),
    discountTotal: Money.meta({ description: 'What it took off these orders.' }),
    revenue: Money.meta({
      description: 'The totals of these orders, tax and shipping included, less their refunds.',
    }),
  })
  .meta({ id: 'DiscountUsage' });

export const DISCOUNT_REPORT_MAX = 500;

export const getDiscountReport = defineRoute({
  operationId: 'getDiscountReport',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/discount-report',
  summary: 'Report the use of discounts',
  description:
    'Of the orders placed in a period of whole days in the store’s time zone, those cancelled and ' +
    `test orders left out; the ${String(DISCOUNT_REPORT_MAX)} discounts with the most revenue.`,
  tags,
  permission: 'discounts:read',
  params: storeParams,
  query: z.object({
    from: Day.meta({ description: 'The first day.' }),
    to: Day.meta({ description: 'The last day, included; at most 366 days after the first.' }),
  }),
  responses: {
    200: z
      .object({ from: Day, to: Day, currency: z.string(), data: z.array(DiscountUsage) })
      .meta({ id: 'DiscountReport' }),
    ...refusals,
    422: Problem,
  },
});

export const DISCOUNT_ROUTES = Object.freeze([
  listDiscounts,
  createDiscount,
  getDiscount,
  updateDiscount,
  deleteDiscount,
  createDiscountCodes,
  listDiscountCodeBatches,
  listDiscountCodes,
  withdrawDiscountCodes,
  getDiscountReport,
] as const);

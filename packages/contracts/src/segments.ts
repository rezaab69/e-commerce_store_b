// Customer segments of the Admin API (API design §10.2; CUS-004): saved filters over a store's
// customers. A segment is one versioned resource. Who is in it is asked of the customers as they
// are now; its count is kept beside it, renewed when it is saved and by the worker every hour,
// because a condition on days changes without anybody changing a customer.
import { z } from 'zod';

import { AMOUNT_MAX } from './catalog.ts';
import { CUSTOMER_LISTED_STATES, CUSTOMER_TAG_MAX_LENGTH } from './customer-fields.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Customer segments'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const SegmentId = typeIdSchema('segment');

export const SEGMENT_FIELDS = [
  'totalSpent',
  'ordersCount',
  'lastOrder',
  'joined',
  'location',
  'tag',
  'marketing',
  'account',
] as const;
export const SEGMENT_MATCHES = ['all', 'any'] as const;
export const SEGMENT_NAME_MAX_LENGTH = 100;
export const SEGMENT_CONDITIONS_MAX = 20;
/** Ten years: the furthest a condition on days looks back. */
export const SEGMENT_DAYS_MAX = 3_650;
/** The most segments one store keeps. */
export const SEGMENTS_MAX = 200;

const amounts = z.enum(['at_least', 'at_most']);
const days = z.enum(['within_days', 'before_days']);
const daysValue = z.int().min(1).max(SEGMENT_DAYS_MAX);

export const SegmentCondition = z
  .discriminatedUnion('field', [
    z.strictObject({
      field: z.literal('totalSpent'),
      relation: amounts,
      value: z.int().min(0).max(AMOUNT_MAX).meta({ description: 'Minor units.' }),
    }),
    z.strictObject({
      field: z.literal('ordersCount'),
      relation: z.enum(['at_least', 'at_most', 'equals']),
      value: z.int().min(0).max(1_000_000),
    }),
    z.strictObject({ field: z.literal('lastOrder'), relation: days, value: daysValue }),
    z.strictObject({ field: z.literal('joined'), relation: days, value: daysValue }),
    z.strictObject({
      field: z.literal('location'),
      relation: z.enum(['is', 'is_not']),
      value: z
        .string()
        .regex(/^[A-Z]{2}(?:-[A-Z0-9]{1,3})?$/)
        .meta({ description: 'A country, `IR`, or a region of one by ISO 3166-2, `IR-23`.' }),
    }),
    z.strictObject({
      field: z.literal('tag'),
      relation: z.enum(['has', 'has_not']),
      value: z.string().trim().min(1).max(CUSTOMER_TAG_MAX_LENGTH),
    }),
    z.strictObject({
      field: z.literal('marketing'),
      relation: z.literal('is'),
      value: z.enum(['subscribed', 'not_subscribed']),
    }),
    z.strictObject({
      field: z.literal('account'),
      relation: z.enum(['is', 'is_not']),
      value: z.enum(CUSTOMER_LISTED_STATES),
    }),
  ])
  .meta({
    id: 'SegmentCondition',
    description:
      'A condition on a customer (CUS-004). `lastOrder` and `joined` count whole days back from ' +
      'now: `within_days` is the last so many, `before_days` is longer ago, which a customer ' +
      'without an order is not. `location` is that of the default address; a customer without ' +
      'one is nowhere, so `is_not` holds. Tags compare case aside.',
  });

export type SegmentCondition = z.output<typeof SegmentCondition>;

const conditions = z.array(SegmentCondition).min(1).max(SEGMENT_CONDITIONS_MAX);

const editable = {
  name: z.string().trim().min(1).max(SEGMENT_NAME_MAX_LENGTH),
  match: z.enum(SEGMENT_MATCHES).meta({ description: 'Whether every condition holds, or one.' }),
  conditions,
};

export const Segment = z
  .object({
    id: SegmentId,
    ...editable,
    customersCount: z.int().nonnegative(),
    countedAt: Timestamp.meta({ description: 'When the count was made; at most hours ago.' }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    version: z.int().positive(),
  })
  .meta({ id: 'Segment', description: 'A saved filter over the store’s customers (CUS-004).' });

const storeParams = z.object({ storeId: StoreId });
const segmentParams = z.object({ storeId: StoreId, segmentId: SegmentId });
const SEGMENTS_PATH = '/admin/v1/stores/{storeId}/segments';
const SEGMENT_PATH = `${SEGMENTS_PATH}/{segmentId}` as const;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listSegments = defineRoute({
  operationId: 'listSegments',
  surface: 'admin',
  method: 'GET',
  path: SEGMENTS_PATH,
  summary: 'List customer segments',
  tags,
  permission: 'customers:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['name', 'createdAt'], 'name'),
    q: searchParam.meta({ description: 'Part of the name.' }),
  }),
  responses: { 200: listOf(Segment), ...refusals, 422: Problem },
});

export const createSegment = defineRoute({
  operationId: 'createSegment',
  surface: 'admin',
  method: 'POST',
  path: SEGMENTS_PATH,
  summary: 'Create a customer segment',
  description: `409 when the store has a segment of this name. At most ${String(SEGMENTS_MAX)}.`,
  tags,
  permission: 'customers:write',
  audit: 'segment.created',
  params: storeParams,
  body: z
    .object({ ...editable, match: editable.match.default('all') })
    .meta({ id: 'CreateSegmentBody' }),
  responses: { 201: Segment, ...refusals, 409: Problem, 422: Problem },
});

export const getSegment = defineRoute({
  operationId: 'getSegment',
  surface: 'admin',
  method: 'GET',
  path: SEGMENT_PATH,
  summary: 'Get a customer segment',
  description: 'Who is in it: `listCustomers` with `segmentId`.',
  tags,
  permission: 'customers:read',
  versioned: true,
  params: segmentParams,
  responses: { 200: Segment, ...refusals },
});

export const updateSegment = defineRoute({
  operationId: 'updateSegment',
  surface: 'admin',
  method: 'PATCH',
  path: SEGMENT_PATH,
  summary: 'Change a customer segment',
  description: 'Omitted fields stay as they are. The count is made again.',
  tags,
  permission: 'customers:write',
  audit: 'segment.updated',
  versioned: true,
  params: segmentParams,
  body: z.object(editable).partial().meta({ id: 'UpdateSegmentBody' }),
  responses: {
    200: Segment,
    ...refusals,
    409: Problem,
    412: versionConflictOf(Segment),
    422: Problem,
  },
});

export const deleteSegment = defineRoute({
  operationId: 'deleteSegment',
  surface: 'admin',
  method: 'DELETE',
  path: SEGMENT_PATH,
  summary: 'Delete a customer segment',
  description: 'The customers stay. 409 while a discount is limited to the segment.',
  tags,
  permission: 'customers:write',
  audit: 'segment.deleted',
  params: segmentParams,
  responses: { 204: null, ...refusals, 409: Problem },
});

/** The longest `conditions` a count takes, as JSON. */
export const SEGMENT_CONDITIONS_QUERY_MAX_LENGTH = 8_192;

export const countSegmentMatches = defineRoute({
  operationId: 'countSegmentMatches',
  surface: 'admin',
  method: 'GET',
  path: `${SEGMENTS_PATH}/matches`,
  summary: 'Count the customers conditions match',
  description: 'The live count of the segment editor. Nothing is saved.',
  tags,
  permission: 'customers:read',
  params: storeParams,
  query: z.object({
    conditions: z
      .string()
      .max(SEGMENT_CONDITIONS_QUERY_MAX_LENGTH)
      .transform((text, context) => {
        try {
          return JSON.parse(text) as unknown;
        } catch {
          context.addIssue({ code: 'custom', message: 'Not JSON' });
          return z.NEVER;
        }
      })
      .pipe(conditions)
      .meta({ description: 'A JSON array of `SegmentCondition`.' }),
    match: editable.match.default('all'),
  }),
  responses: {
    200: z.object({ count: z.int().nonnegative() }).meta({ id: 'SegmentMatches' }),
    ...refusals,
    422: Problem,
  },
});

export const SEGMENT_ROUTES = Object.freeze([
  listSegments,
  createSegment,
  countSegmentMatches,
  getSegment,
  updateSegment,
  deleteSegment,
] as const);

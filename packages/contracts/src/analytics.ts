// Analytics (API design §10.2, §10.3; ANL-001 to ANL-003; P6-WP4): what the storefront tells of its
// visitors, the dashboard, and the reports. Sales are read from the orders whenever they are asked
// for; visits are counted from the events once an hour. Days are those of the store's time zone.
import { z } from 'zod';

import { CartId } from './carts.ts';
import { ProductId } from './catalog.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { Money } from './storefront.ts';
import { StoreId } from './tenancy.ts';

/** `purchase` is missing here: the platform records it itself, from the order. */
export const STOREFRONT_EVENT_TYPES = [
  'page_view',
  'product_view',
  'add_to_cart',
  'checkout_started',
] as const;

export const EVENT_PATH_MAX_LENGTH = 500;
export const EVENT_REFERRER_MAX_LENGTH = 1_000;
export const CAMPAIGN_VALUE_MAX_LENGTH = 200;

const campaignValue = z.string().trim().max(CAMPAIGN_VALUE_MAX_LENGTH).optional();

/** The parameters of a campaign's link (`utm_…`), and the click identifiers of ad networks. */
export const CampaignParameters = z
  .object({
    source: campaignValue,
    medium: campaignValue,
    campaign: campaignValue,
    term: campaignValue,
    content: campaignValue,
    /** The network whose click identifier the address carried. */
    clickFrom: z.enum(['google', 'facebook', 'tiktok', 'bing']).optional(),
  })
  .meta({ id: 'CampaignParameters' });

const eventTags = ['Events'];

export const recordStorefrontEvent = defineRoute({
  operationId: 'recordStorefrontEvent',
  surface: 'storefront',
  method: 'POST',
  path: '/storefront/v1/events',
  summary: 'Record what a visitor did',
  description:
    'For first-party measurement (ANL-003). Send it only for a visitor who may be counted: where ' +
    'the law asks for consent, after it was given. Of the shopper’s address and browser the ' +
    'platform keeps a pseudonym that changes daily, and nothing else. `add_to_cart` and ' +
    '`checkout_started` count only in a session a `page_view` began. Always 204, also for a ' +
    'crawler, which is not counted.',
  tags: eventTags,
  body: z
    .strictObject({
      type: z.enum(STOREFRONT_EVENT_TYPES),
      path: z.string().startsWith('/').max(EVENT_PATH_MAX_LENGTH),
      referrer: z.string().max(EVENT_REFERRER_MAX_LENGTH).optional().meta({
        description: 'The page before this one, as the browser names it. Only its site is kept.',
      }),
      campaign: CampaignParameters.optional(),
      productId: ProductId.optional(),
      cartId: CartId.optional(),
    })
    .meta({ id: 'RecordStorefrontEventBody' }),
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
    429: Problem,
  },
});

const Day = z.iso.date();
const Count = z.int().nonnegative();
/** How many of ten thousand. */
const Share = z.int().min(0).max(10_000).nullable();

export const ANALYTICS_RANGE_MAX_DAYS = 366;

const range = {
  from: Day.meta({ description: 'The first day.' }),
  to: Day.meta({ description: 'The last day, included; at most 366 days after the first.' }),
};

const tags = ['Analytics'];
const storeParams = z.object({ storeId: StoreId });
const refusals = { 401: Problem, 403: Problem, 404: Problem };

/** A figure of the period, and of the one of the same length just before it. */
const compared = <T extends z.ZodType>(value: T) => z.object({ current: value, previous: value });

export const AnalyticsOverview = z
  .object({
    from: Day,
    to: Day,
    previousFrom: Day,
    previousTo: Day,
    currency: z.string(),
    sales: compared(Money).meta({
      description:
        'The totals of the orders placed in the period, tax and shipping included, less their ' +
        'refunds. Cancelled orders and test orders count nowhere.',
    }),
    orders: compared(Count),
    averageOrderValue: compared(Money.nullable()).meta({ description: 'Null without orders.' }),
    sessions: compared(Count).meta({
      description: 'Visits, each ending after half an hour without a page. Counted every hour.',
    }),
    conversionBps: compared(Share).meta({
      description: 'Of ten thousand sessions, those with an order. Null without sessions.',
    }),
    days: z.array(z.object({ date: Day, sales: Money, orders: Count, sessions: Count })),
    previousDays: z.array(z.object({ date: Day, sales: Money, orders: Count, sessions: Count })),
    funnel: z
      .object({
        sessions: Count,
        viewedProduct: Count,
        addedToCart: Count,
        startedCheckout: Count,
        purchased: Count,
      })
      .meta({ description: 'Sessions that came at least so far (ANL-003).' }),
    topProducts: z.array(
      z.object({ productId: ProductId, title: z.string(), quantity: Count, sales: Money }),
    ),
    topSources: z.array(z.object({ source: z.string(), sessions: Count })),
  })
  .meta({ id: 'AnalyticsOverview' });

export const getAnalyticsOverview = defineRoute({
  operationId: 'getAnalyticsOverview',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/analytics/overview',
  summary: 'Get the key figures of a period',
  tags,
  permission: 'analytics:read',
  params: storeParams,
  query: z.object(range),
  responses: { 200: AnalyticsOverview, ...refusals, 422: Problem },
});

export const ANALYTICS_REPORTS = [
  'sales_by_day',
  'sales_by_product',
  'sales_by_collection',
  'sales_by_discount',
  'sales_by_country',
  'sales_by_channel',
  'sales_by_source',
  'customers',
  'sessions_by_source',
  'inventory',
] as const;

/** Rows of a report, at most; `isTruncated` says that there were more. */
export const ANALYTICS_REPORT_MAX = 5_000;

export const ANALYTICS_COLUMNS = [
  'day',
  'product',
  'variant',
  'sku',
  'collection',
  'code',
  'discount',
  'country',
  'channel',
  'source',
  'medium',
  'campaign',
  'customerType',
  'customers',
  'orders',
  'quantity',
  'refundedQuantity',
  'sessions',
  'onHand',
  'available',
  'discountTotal',
  'sales',
] as const;

export const AnalyticsReport = z
  .object({
    report: z.enum(ANALYTICS_REPORTS),
    from: Day,
    to: Day,
    currency: z.string(),
    columns: z.array(
      z.object({
        name: z.enum(ANALYTICS_COLUMNS),
        type: z.enum(['text', 'day', 'country', 'code', 'count', 'money']).meta({
          description:
            '`money` is in minor units of the currency; `code` one of a few known words.',
        }),
      }),
    ),
    rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).meta({
      description: 'A value for each column; null for one that is not known.',
    }),
    isTruncated: z.boolean(),
  })
  .meta({ id: 'AnalyticsReport', description: 'A table (ANL-002).' });

export const getAnalyticsReport = defineRoute({
  operationId: 'getAnalyticsReport',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/stores/{storeId}/analytics/reports/{report}',
  summary: 'Get a report',
  description:
    'Sales as on the overview, except by product and collection: those are the lines’ totals ' +
    'after discounts, before refunds and without shipping. `inventory` shows the stock of now, ' +
    'with what was sold in the period. 403 `plan_limit_exceeded` when the plan has no reports.',
  tags,
  permission: 'analytics:read',
  params: z.object({ storeId: StoreId, report: z.enum(ANALYTICS_REPORTS) }),
  query: z.object(range),
  responses: { 200: AnalyticsReport, ...refusals, 422: Problem },
});

export const ANALYTICS_ROUTES = Object.freeze([getAnalyticsOverview, getAnalyticsReport] as const);

export const STOREFRONT_EVENT_ROUTES = Object.freeze([recordStorefrontEvent] as const);

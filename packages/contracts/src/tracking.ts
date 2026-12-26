// Tracking, consent and product feeds (P6-WP5; SFR-011, SFR-012, MKT-002; security §10): which pixels
// a store has, the choice of each visitor, and the feeds that shopping and social catalogs read.
import { z } from 'zod';

import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';
import { trackingFields } from './tracking-settings.ts';

const tags = ['Settings'];
const storeParams = z.object({ storeId: StoreId });
const TRACKING_PATH = '/admin/v1/stores/{storeId}/settings/tracking';

export const TrackingSettings = z
  .object({ ...trackingFields, version: z.int().positive() })
  .meta({ id: 'TrackingSettings', description: 'Settings → Tracking & consent.' });

export const getTrackingSettings = defineRoute({
  operationId: 'getTrackingSettings',
  surface: 'admin',
  method: 'GET',
  path: TRACKING_PATH,
  summary: 'Get the settings of tracking and consent',
  tags,
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: TrackingSettings, 401: Problem, 403: Problem, 404: Problem },
});

export const updateTrackingSettings = defineRoute({
  operationId: 'updateTrackingSettings',
  surface: 'admin',
  method: 'PATCH',
  path: TRACKING_PATH,
  summary: 'Update the settings of tracking and consent',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version.',
  tags,
  permission: 'settings:write',
  audit: 'settings.tracking_updated',
  versioned: true,
  params: storeParams,
  body: z.object(trackingFields).partial().meta({ id: 'UpdateTrackingSettingsRequest' }),
  responses: {
    200: TrackingSettings,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(TrackingSettings),
    422: Problem,
  },
});

/** What visitors can refuse; what a store cannot work without is not asked. */
export const CONSENT_CATEGORIES = ['analytics', 'marketing'] as const;

/** The version of the question: another one is asked again. */
export const CONSENT_VERSION = 1;

/** Where the visitor is: consent comes before tracking, or tracking until they refuse. */
export const CONSENT_REGIONS = ['opt_in', 'opt_out'] as const;

export const recordConsent = defineRoute({
  operationId: 'recordConsent',
  surface: 'storefront',
  method: 'POST',
  path: '/storefront/v1/consent',
  summary: 'Record what a visitor chose',
  description:
    'Kept as proof of the choice (SFR-011), under an identifier made at random in the browser ' +
    'that nothing else has. Without `analytics` the visit under way is forgotten at once.',
  tags: ['Events'],
  body: z
    .strictObject({
      consentId: z.uuid().meta({ description: 'Random, kept with the choice in the browser.' }),
      analytics: z.boolean(),
      marketing: z.boolean(),
      region: z.enum(CONSENT_REGIONS),
      version: z.int().min(1).max(1_000),
    })
    .meta({ id: 'RecordConsentBody' }),
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    422: Problem,
    429: Problem,
  },
});

export const FEED_CHANNELS = ['google', 'meta'] as const;

export const ProductFeed = z
  .object({
    channel: z.enum(FEED_CHANNELS),
    enabled: z.boolean(),
    url: z.url().meta({ description: 'The address to give to the channel.' }),
    generatedAt: z.iso.datetime().nullable().meta({ description: 'Null until it was made once.' }),
    items: z.int().nonnegative().meta({ description: 'Variants in the feed.' }),
    skipped: z.int().nonnegative().meta({
      description: 'Variants left out because the channel would refuse them: without an image.',
    }),
    failedAt: z.iso.datetime().nullable().meta({
      description: 'When making it last failed; the feed before is served on.',
    }),
  })
  .meta({ id: 'ProductFeed', description: 'A list of products for a catalog (MKT-002).' });

const FEEDS_PATH = '/admin/v1/stores/{storeId}/product-feeds';
const feedTags = ['Product feeds'];

export const listProductFeeds = defineRoute({
  operationId: 'listProductFeeds',
  surface: 'admin',
  method: 'GET',
  path: FEEDS_PATH,
  summary: 'List the product feeds',
  description: 'One for each channel, made or not.',
  tags: feedTags,
  permission: 'settings:read',
  params: storeParams,
  responses: {
    200: z.object({ data: z.array(ProductFeed) }).meta({ id: 'ProductFeedList' }),
    401: Problem,
    403: Problem,
    404: Problem,
  },
});

export const updateProductFeed = defineRoute({
  operationId: 'updateProductFeed',
  surface: 'admin',
  method: 'PUT',
  path: `${FEEDS_PATH}/{channel}`,
  summary: 'Turn a product feed on or off',
  description: 'Turned on, it is made within a minute and again every six hours.',
  tags: feedTags,
  permission: 'settings:write',
  audit: 'settings.product_feed_updated',
  params: z.object({ storeId: StoreId, channel: z.enum(FEED_CHANNELS) }),
  body: z.object({ enabled: z.boolean() }).meta({ id: 'UpdateProductFeedRequest' }),
  responses: { 200: ProductFeed, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const getStorefrontProductFeed = defineRoute({
  operationId: 'getStorefrontProductFeed',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/product-feeds/{channel}',
  summary: 'Get where a product feed can be read',
  description: 'The file as it was last made (RSS 2.0 with Google’s `g:` attributes).',
  tags: ['Catalog'],
  params: z.object({ channel: z.enum(FEED_CHANNELS) }),
  responses: {
    200: z
      .object({
        url: z.url().meta({ description: 'Valid for a few minutes.' }),
        generatedAt: z.iso.datetime(),
      })
      .meta({ id: 'StorefrontProductFeed' }),
    401: Problem,
    403: Problem,
    404: Problem,
  },
});

export const TRACKING_SETTINGS_ROUTES = Object.freeze([
  getTrackingSettings,
  updateTrackingSettings,
] as const);

export const PRODUCT_FEED_ROUTES = Object.freeze([listProductFeeds, updateProductFeed] as const);

export const STOREFRONT_TRACKING_ROUTES = Object.freeze([
  recordConsent,
  getStorefrontProductFeed,
] as const);

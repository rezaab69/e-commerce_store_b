// Product reviews (P6-WP8; CAT-011; API design §10.2, §10.3): whoever has an order's page can review
// what was in it, once it reached them, so every review is of a purchase. Reviews are plain text.
// Staff see each one, and decide what shoppers see.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { Rating, STOREFRONT_ROUTES, StorefrontImage } from './storefront.ts';
import { StoreId } from './tenancy.ts';

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

const ReviewId = typeIdSchema('review');
export const REVIEW_STATUSES = ['pending', 'published', 'rejected'] as const;
/** What in a review asks for a look before it is shown. */
const REVIEW_SUSPICIONS = ['link', 'shouting', 'repeated'] as const;
export const REVIEW_TITLE_MAX_LENGTH = 120;
export const REVIEW_BODY_MAX_LENGTH = 3_000;
export const REVIEW_AUTHOR_MAX_LENGTH = 60;

const stars = z.int().min(1).max(5);

export const Review = z
  .object({
    id: ReviewId,
    status: z.enum(REVIEW_STATUSES),
    rating: stars,
    title: z.string(),
    body: z.string(),
    authorName: z.string(),
    suspicions: z.array(z.enum(REVIEW_SUSPICIONS)).meta({
      description: 'Why it waits for staff, where the store shows others at once.',
    }),
    product: z.object({ id: typeIdSchema('product'), title: z.string() }),
    order: z.object({ id: typeIdSchema('order'), name: z.string() }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
  })
  .meta({ id: 'Review' });

const tags = ['Reviews'];
const storeParams = z.object({ storeId: StoreId });
const reviewParams = z.object({ storeId: StoreId, reviewId: ReviewId });
const REVIEWS_PATH = '/admin/v1/stores/{storeId}/reviews';
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listReviews = defineRoute({
  operationId: 'listReviews',
  surface: 'admin',
  method: 'GET',
  path: REVIEWS_PATH,
  summary: 'List reviews',
  description: 'The newest first. `q` finds a part of the text or of the author’s name.',
  tags,
  permission: 'products:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    q: searchParam,
    status: z.enum(REVIEW_STATUSES).optional(),
    rating: z.coerce.number().pipe(stars).optional(),
    productId: typeIdSchema('product').optional(),
  }),
  responses: { 200: listOf(Review), ...refusals, 422: Problem },
});

export const moderateReview = defineRoute({
  operationId: 'moderateReview',
  surface: 'admin',
  method: 'PATCH',
  path: `${REVIEWS_PATH}/{reviewId}`,
  summary: 'Show a review to shoppers, or not',
  description: 'Its words are the shopper’s: nobody can change them.',
  tags,
  permission: 'products:write',
  audit: 'review.moderated',
  params: reviewParams,
  body: z.object({ status: z.enum(['published', 'rejected']) }).meta({ id: 'ModerateReviewBody' }),
  responses: { 200: Review, ...refusals, 422: Problem },
});

export const deleteReview = defineRoute({
  operationId: 'deleteReview',
  surface: 'admin',
  method: 'DELETE',
  path: `${REVIEWS_PATH}/{reviewId}`,
  summary: 'Delete a review',
  description: 'For good, such as when its author asks for it.',
  tags,
  permission: 'products:write',
  audit: 'review.deleted',
  params: reviewParams,
  responses: { 204: null, ...refusals },
});

export const REVIEW_REQUEST_DAYS_MAX = 60;

const reviewSettings = {
  requestEmails: z.boolean().meta({
    description:
      'Whether shoppers who agreed to marketing emails are asked for a review, once per order.',
  }),
  requestAfterDays: z.int().min(1).max(REVIEW_REQUEST_DAYS_MAX).meta({
    description: 'After the last of the order was sent.',
  }),
  moderation: z.enum(['all', 'suspicious']).meta({
    description:
      '`all`: a review is shown once staff publish it. `suspicious`: at once, unless something ' +
      'in it asks for a look.',
  }),
};

export const ReviewSettings = z
  .object({ ...reviewSettings, version: z.int().positive() })
  .meta({ id: 'ReviewSettings' });

const SETTINGS_PATH = '/admin/v1/stores/{storeId}/settings/reviews';

export const getReviewSettings = defineRoute({
  operationId: 'getReviewSettings',
  surface: 'admin',
  method: 'GET',
  path: SETTINGS_PATH,
  summary: 'Get the settings of reviews',
  tags: ['Settings'],
  permission: 'settings:read',
  versioned: true,
  params: storeParams,
  responses: { 200: ReviewSettings, ...refusals },
});

export const updateReviewSettings = defineRoute({
  operationId: 'updateReviewSettings',
  surface: 'admin',
  method: 'PATCH',
  path: SETTINGS_PATH,
  summary: 'Update the settings of reviews',
  description:
    'Needs `If-Match` with the version read; 412 with the current settings when they changed ' +
    'since. The settings groups of a store share one version.',
  tags: ['Settings'],
  permission: 'settings:write',
  audit: 'settings.reviews_updated',
  versioned: true,
  params: storeParams,
  body: z.object(reviewSettings).partial().meta({ id: 'UpdateReviewSettingsRequest' }),
  responses: {
    200: ReviewSettings,
    ...refusals,
    412: versionConflictOf(ReviewSettings),
    422: Problem,
  },
});

export const REVIEW_ROUTES = Object.freeze([listReviews, moderateReview, deleteReview] as const);
export const REVIEW_SETTINGS_ROUTES = Object.freeze([
  getReviewSettings,
  updateReviewSettings,
] as const);

const ReviewText = {
  rating: stars,
  title: z.string(),
  body: z.string(),
  authorName: z.string(),
};

export const StorefrontReview = z
  .object({ ...ReviewText, createdAt: Timestamp })
  .meta({ id: 'StorefrontReview', description: 'By somebody who bought the product.' });

export const listStorefrontReviews = defineRoute({
  operationId: 'listStorefrontReviews',
  surface: 'storefront',
  method: 'GET',
  path: '/storefront/v1/products/{productHandle}/reviews',
  summary: 'List the reviews of a product',
  description: 'Those the store shows, the newest first.',
  tags: ['Catalog'],
  cacheable: true,
  params: z.object({ productHandle: z.string().min(1).max(255) }),
  query: z.object({ ...pageQuery }),
  responses: {
    200: listOf(StorefrontReview).extend({ rating: Rating.nullable() }),
    ...refusals,
    422: Problem,
  },
});

const ReviewableItem = z
  .object({
    productId: typeIdSchema('product'),
    title: z.string(),
    image: StorefrontImage.nullable(),
    review: z
      .object({ ...ReviewText, status: z.enum(REVIEW_STATUSES) })
      .nullable()
      .meta({ description: 'What this order’s shopper wrote about it.' }),
  })
  .meta({ id: 'ReviewableItem' });

const ORDER_REVIEWS_PATH = '/storefront/v1/orders/{orderToken}/reviews';
const orderToken = z.string().min(1).max(100);

export const listOrderReviews = defineRoute({
  operationId: 'listOrderReviews',
  surface: 'storefront',
  method: 'GET',
  path: ORDER_REVIEWS_PATH,
  summary: 'List what of an order can be reviewed',
  description:
    'Each product once, when it has reached the shopper: none of a cancelled, refunded, unpaid or ' +
    'test order.',
  tags: ['Orders'],
  params: z.object({ orderToken }),
  responses: { 200: z.object({ data: z.array(ReviewableItem) }), ...refusals },
});

export const writeReview = defineRoute({
  operationId: 'writeReview',
  surface: 'storefront',
  method: 'PUT',
  path: `${ORDER_REVIEWS_PATH}/{productId}`,
  summary: 'Review a product of an order',
  description:
    'Once per order and product; again, it replaces what was written, which staff then see anew. ' +
    '404 for what cannot be reviewed. Limited per shopper.',
  tags: ['Orders'],
  params: z.object({ orderToken, productId: typeIdSchema('product') }),
  body: z
    .object({
      rating: stars,
      title: z.string().trim().max(REVIEW_TITLE_MAX_LENGTH).default(''),
      body: z.string().trim().max(REVIEW_BODY_MAX_LENGTH).default(''),
      authorName: z.string().trim().min(1).max(REVIEW_AUTHOR_MAX_LENGTH),
    })
    .meta({ id: 'WriteReviewBody', description: 'Plain text.' }),
  responses: { 200: ReviewableItem, ...refusals, 422: Problem, 429: Problem },
});

/** What a page of the store is rendered from. */
export const THEME_DATA_ROUTES = Object.freeze([
  ...STOREFRONT_ROUTES,
  listStorefrontReviews,
] as const);

export const SHOPPER_REVIEW_ROUTES = Object.freeze([
  listStorefrontReviews,
  listOrderReviews,
  writeReview,
] as const);

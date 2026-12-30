// The marketplace's apps (P8-WP5; API-009, PLT-009; ADR-029). A partner sends a listing for review
// with what the app asks for; staff accept it or send it back; every store can then find and
// install the app, and gives it at most what was reviewed.
import { z } from 'zod';

import { AppExtension, AppId, HttpsUrl } from './apps.ts';
import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { OrganizationId, StoreId } from './tenancy.ts';

export const AppSubmissionId = typeIdSchema('appSubmission');

export const APP_SUBMISSION_STATUSES = [
  'waiting',
  'reviewing',
  'accepted',
  'returned',
  'replaced',
  'withdrawn',
] as const;

export const APP_CATEGORIES = [
  'marketing',
  'sales',
  'products',
  'orders_shipping',
  'customers',
  'finance',
  'reporting',
  'other',
] as const;

export type AppCategory = (typeof APP_CATEGORIES)[number];

export const APP_TAGLINE_MAX = 100;
export const APP_DESCRIPTION_MAX = 4_000;

const Moment = z.iso.datetime();
const tags = ['Marketplace'];

const listingFields = {
  tagline: z.string().trim().min(10).max(APP_TAGLINE_MAX).meta({
    description: 'What it does for a store, in a sentence.',
  }),
  description: z.string().trim().min(50).max(APP_DESCRIPTION_MAX).meta({
    description: 'Plain text; an empty line begins a paragraph.',
  }),
  category: z.enum(APP_CATEGORIES),
  installUrl: HttpsUrl.meta({
    description:
      'Where the app begins its installation (OAuth). The merchant is sent there with `store_id`.',
    examples: ['https://loyalty.example.com/install'],
  }),
  supportEmail: z.email().max(254),
  privacyUrl: HttpsUrl.meta({ description: 'What the app does with the data it gets.' }),
};

export const SubmitAppListingRequest = z
  .strictObject(listingFields)
  .meta({ id: 'SubmitAppListingRequest' });

const submissionFields = {
  id: AppSubmissionId,
  appId: AppId,
  name: z.string(),
  ...listingFields,
  permissions: z.array(z.string()).meta({
    description: 'What the app asked for when it was submitted, and the most a listing gives it.',
  }),
  eventTopics: z.array(z.string()),
  extensions: z.array(AppExtension).meta({
    description: 'What it adds to a store’s pages, address included (ADR-030).',
  }),
  status: z.enum(APP_SUBMISSION_STATUSES).meta({
    description:
      '`accepted`: it is the listing in the marketplace. `returned`: it needs the changes of the ' +
      'note. `replaced`: a newer one took its place. `withdrawn`: it was taken down.',
  }),
  note: z.string().nullable().meta({ description: 'What the platform says to the partner.' }),
  submittedAt: Moment,
  decidedAt: Moment.nullable(),
};

export const AppSubmission = z.object(submissionFields).meta({ id: 'AppSubmission' });

const refusals = { 401: Problem, 403: Problem, 404: Problem } as const;
const organizationParams = z.object({ orgId: OrganizationId });
const appParams = organizationParams.extend({ appId: AppId });
const LISTING_PATH = '/admin/v1/organizations/{orgId}/apps/{appId}/listing';

export const listAppSubmissions = defineRoute({
  operationId: 'listAppSubmissions',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/organizations/{orgId}/app-submissions',
  summary: 'List the listings an organization submitted',
  description: 'The newest first, 50 at most. Owners and admins of the organization only.',
  tags,
  permission: 'account',
  params: organizationParams,
  responses: {
    200: z.object({ data: z.array(AppSubmission) }).meta({ id: 'AppSubmissionList' }),
    ...refusals,
  },
});

export const submitAppListing = defineRoute({
  operationId: 'submitAppListing',
  surface: 'admin',
  method: 'POST',
  path: LISTING_PATH,
  summary: 'Submit an app for the marketplace',
  description:
    'Sends the listing with the app’s name, permissions and topics as they are now. One that ' +
    'still waits for its review is replaced; a listing in the marketplace stays until the new ' +
    'one is accepted. Partner apps only: 409 with `meta.reason` `custom_app` for another.',
  tags,
  permission: 'account',
  audit: 'app_listing.submitted',
  params: appParams,
  body: SubmitAppListingRequest,
  responses: { 201: AppSubmission, ...refusals, 409: Problem, 422: Problem },
});

export const withdrawAppListing = defineRoute({
  operationId: 'withdrawAppListing',
  surface: 'admin',
  method: 'DELETE',
  path: LISTING_PATH,
  summary: 'Take an app out of the marketplace',
  description: 'And end a review that is open. Stores that have the app keep it.',
  tags,
  permission: 'account',
  audit: 'app_listing.withdrawn',
  params: appParams,
  responses: { 204: null, ...refusals },
});

// --- What a store sees ---

const marketplaceFields = {
  appId: AppId,
  name: z.string(),
  tagline: z.string(),
  category: z.enum(APP_CATEGORIES),
  developer: z.string(),
  isInstalled: z.boolean(),
};

export const MarketplaceApp = z.object(marketplaceFields).meta({ id: 'MarketplaceApp' });

export const MarketplaceAppDetail = z
  .object({
    ...marketplaceFields,
    description: z.string(),
    websiteUrl: z.string().nullable(),
    supportEmail: z.string(),
    privacyUrl: z.string(),
    permissions: z.array(z.string()),
    extensions: z.array(AppExtension),
    listedAt: Moment,
    installUrl: z.string().meta({
      description:
        'Where to send the browser: the app’s own address, with this store in `store_id`. The ' +
        'store agrees afterwards, on the consent page.',
    }),
  })
  .meta({ id: 'MarketplaceAppDetail' });

const storeParams = z.object({ storeId: StoreId });
const MARKETPLACE_PATH = '/admin/v1/stores/{storeId}/marketplace/apps';

export const listMarketplaceApps = defineRoute({
  operationId: 'listMarketplaceApps',
  surface: 'admin',
  method: 'GET',
  path: MARKETPLACE_PATH,
  summary: 'Find apps in the marketplace',
  description: 'By name. `query` is looked for in the name, the tagline and the description.',
  tags,
  permission: 'store:read',
  personOnly: true,
  params: storeParams,
  query: z.object({
    ...pageQuery,
    query: z.string().trim().max(100).optional(),
    category: z.enum(APP_CATEGORIES).optional(),
  }),
  responses: {
    200: listOf(MarketplaceApp).meta({ id: 'MarketplaceAppList' }),
    ...refusals,
    422: Problem,
  },
});

export const getMarketplaceApp = defineRoute({
  operationId: 'getMarketplaceApp',
  surface: 'admin',
  method: 'GET',
  path: `${MARKETPLACE_PATH}/{appId}`,
  summary: 'Get an app of the marketplace',
  tags,
  permission: 'store:read',
  personOnly: true,
  params: storeParams.extend({ appId: AppId }),
  responses: { 200: MarketplaceAppDetail, ...refusals },
});

export const APP_LISTING_ROUTES = Object.freeze([
  listAppSubmissions,
  submitAppListing,
  withdrawAppListing,
  listMarketplaceApps,
  getMarketplaceApp,
] as const);

// --- The review, in the platform console ---

const reviewFields = {
  ...submissionFields,
  partner: z.object({
    organizationId: OrganizationId,
    name: z.string(),
    contactEmail: z.string().nullable(),
    websiteUrl: z.string().nullable(),
  }),
  assignedTo: z.string().nullable().meta({ description: 'The staff member who reviews it.' }),
};

export const AppReview = z.object(reviewFields).meta({ id: 'AppReview' });

export const AppReviewDetail = z
  .object({
    ...reviewFields,
    listed: z
      .object({
        name: z.string(),
        ...listingFields,
        permissions: z.array(z.string()),
        extensions: z.array(AppExtension),
      })
      .nullable()
      .meta({ description: 'What the marketplace shows now, when it is another submission.' }),
  })
  .meta({ id: 'AppReviewDetail' });

const reviewTags = ['App reviews'];
const reviewers = ['trust_safety', 'admin'] as const;
const reviewParams = z.object({ submissionId: AppSubmissionId });
const REVIEWS_PATH = '/platform/v1/app-submissions';
const Note = z.string().trim().min(3).max(4_000);

export const listAppReviews = defineRoute({
  operationId: 'listAppReviews',
  surface: 'platform',
  method: 'GET',
  path: REVIEWS_PATH,
  summary: 'List submitted apps',
  description: 'What waits, oldest first; what is decided, newest first.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'app_submission.listed',
  query: z.object({
    ...pageQuery,
    status: z.enum(APP_SUBMISSION_STATUSES).exclude(['replaced']).default('waiting'),
  }),
  responses: {
    200: listOf(AppReview).meta({ id: 'AppReviewList' }),
    401: Problem,
    403: Problem,
    422: Problem,
  },
});

export const getAppReview = defineRoute({
  operationId: 'getAppReview',
  surface: 'platform',
  method: 'GET',
  path: `${REVIEWS_PATH}/{submissionId}`,
  summary: 'Get a submitted app beside its listing',
  tags: reviewTags,
  staff: reviewers,
  audit: 'app_submission.viewed',
  params: reviewParams,
  responses: { 200: AppReviewDetail, ...refusals },
});

export const takeAppReview = defineRoute({
  operationId: 'takeAppReview',
  surface: 'platform',
  method: 'POST',
  path: `${REVIEWS_PATH}/{submissionId}/actions/take`,
  summary: 'Take an app to review it',
  description: 'Also from somebody else who has it. 409 once it is decided or replaced.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'app_submission.taken',
  params: reviewParams,
  responses: { 200: AppReview, ...refusals, 409: Problem },
});

export const decideAppReview = defineRoute({
  operationId: 'decideAppReview',
  surface: 'platform',
  method: 'POST',
  path: `${REVIEWS_PATH}/{submissionId}/actions/decide`,
  summary: 'List an app, or send it back',
  description:
    'Accepting puts it into the marketplace at once, in place of the listing before. The ' +
    'partner gets the note by email. 409 once it is decided or replaced.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'app_submission.decided',
  params: reviewParams,
  body: z
    .strictObject({
      outcome: z.enum(['accepted', 'returned']),
      note: Note.meta({ description: 'For the partner to read.' }),
    })
    .meta({ id: 'DecideAppReviewRequest' }),
  responses: { 200: AppReview, ...refusals, 409: Problem, 422: Problem },
});

export const takeDownApp = defineRoute({
  operationId: 'takeDownApp',
  surface: 'platform',
  method: 'POST',
  path: `${REVIEWS_PATH}/{submissionId}/actions/take-down`,
  summary: 'Take an app out of the marketplace',
  description:
    'Ends new installations. With `stop`, the app itself ends, for good: every token and every ' +
    'delivery, in all stores. The partner gets the note by email. 409 for one that is not listed.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'app_submission.taken_down',
  params: reviewParams,
  body: z
    .strictObject({
      note: Note.meta({ description: 'For the partner to read.' }),
      stop: z.boolean().default(false),
    })
    .meta({ id: 'TakeDownAppRequest' }),
  responses: { 200: AppReview, ...refusals, 409: Problem, 422: Problem },
});

export const APP_REVIEW_ROUTES = Object.freeze([
  listAppReviews,
  getAppReview,
  takeAppReview,
  decideAppReview,
  takeDownApp,
] as const);

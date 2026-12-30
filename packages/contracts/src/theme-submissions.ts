// Themes that partners send for review (P8.4.4; ADR-028; storefront §17). A partner submits from a
// development store, usually through `sb-theme submit` with an API token of it; the platform's
// staff read the source in the console, and accept it or send it back with a note.
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery } from './list.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { OrganizationId, StoreId } from './tenancy.ts';

export const ThemeSubmissionId = typeIdSchema('themeSubmission');

export const THEME_SUBMISSION_STATUSES = [
  'waiting',
  'reviewing',
  'accepted',
  'returned',
  'replaced',
] as const;

const Moment = z.iso.datetime();
const tags = ['Theme submissions'];

const submissionFields = {
  id: ThemeSubmissionId,
  slug: z.string(),
  name: z.string(),
  version: z.string(),
  status: z.enum(THEME_SUBMISSION_STATUSES).meta({
    description:
      '`returned`: it needs the changes of the note. `replaced`: a newer one came before the ' +
      'review ended.',
  }),
  note: z.string().nullable().meta({ description: 'What the review says to the partner.' }),
  submittedAt: Moment,
  decidedAt: Moment.nullable(),
};

export const ThemeSubmission = z.object(submissionFields).meta({ id: 'ThemeSubmission' });

export const SubmitThemeRequest = z
  .object({
    format: z.literal(1),
    files: z.record(z.string().min(1).max(200), z.string()).meta({
      description: 'The text of each file by its path, as `sb-theme package` writes them.',
    }),
  })
  .meta({ id: 'SubmitThemeRequest' });

export const submitTheme = defineRoute({
  operationId: 'submitTheme',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/stores/{storeId}/theme-submissions',
  summary: 'Submit a theme for review',
  description:
    'From a development store of a partner; elsewhere 403 with `meta.reason` ' +
    '`development_store_required`. The files are checked, and never run: 422 lists what is wrong, ' +
    'each with its file and line. 409 with `meta.reason` `theme_name_taken` when another partner ' +
    'has a theme of this name. One that still waits for its review is replaced.',
  tags,
  permission: 'themes:write',
  audit: 'theme_submission.created',
  params: z.object({ storeId: StoreId }),
  body: SubmitThemeRequest,
  responses: {
    201: ThemeSubmission,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    422: Problem,
  },
});

export const listThemeSubmissions = defineRoute({
  operationId: 'listThemeSubmissions',
  surface: 'admin',
  method: 'GET',
  path: '/admin/v1/organizations/{orgId}/theme-submissions',
  summary: 'List the themes an organization submitted',
  description: 'The newest first, 50 at most. Owners and admins of the organization only.',
  tags,
  permission: 'account',
  params: z.object({ orgId: OrganizationId }),
  responses: {
    200: z.object({ data: z.array(ThemeSubmission) }).meta({ id: 'ThemeSubmissionList' }),
    401: Problem,
    403: Problem,
    404: Problem,
  },
});

export const THEME_SUBMISSION_ROUTES = Object.freeze([submitTheme, listThemeSubmissions] as const);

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

export const ThemeReview = z.object(reviewFields).meta({ id: 'ThemeReview' });

export const ThemeReviewDetail = z
  .object({
    ...reviewFields,
    previousVersion: z.string().nullable().meta({ description: 'The last one accepted.' }),
    files: z.array(
      z.object({
        path: z.string(),
        text: z.string(),
        change: z.enum(['added', 'changed', 'same']).meta({
          description: 'Against the last accepted version; `added` for all files without one.',
        }),
      }),
    ),
    removedFiles: z.array(z.string()),
  })
  .meta({ id: 'ThemeReviewDetail' });

const reviewTags = ['Theme reviews'];
const reviewers = ['trust_safety', 'admin'] as const;
const reviewParams = z.object({ submissionId: ThemeSubmissionId });
const REVIEWS_PATH = '/platform/v1/theme-submissions';
const refusals = { 401: Problem, 403: Problem, 404: Problem } as const;

export const listThemeReviews = defineRoute({
  operationId: 'listThemeReviews',
  surface: 'platform',
  method: 'GET',
  path: REVIEWS_PATH,
  summary: 'List submitted themes',
  description: 'What waits, oldest first; what is decided, newest first.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'theme_submission.listed',
  query: z.object({
    ...pageQuery,
    status: z.enum(THEME_SUBMISSION_STATUSES).exclude(['replaced']).default('waiting'),
  }),
  responses: {
    200: listOf(ThemeReview).meta({ id: 'ThemeReviewList' }),
    401: Problem,
    403: Problem,
    422: Problem,
  },
});

export const getThemeReview = defineRoute({
  operationId: 'getThemeReview',
  surface: 'platform',
  method: 'GET',
  path: `${REVIEWS_PATH}/{submissionId}`,
  summary: 'Get a submitted theme with its files',
  tags: reviewTags,
  staff: reviewers,
  audit: 'theme_submission.viewed',
  params: reviewParams,
  responses: { 200: ThemeReviewDetail, ...refusals },
});

export const takeThemeReview = defineRoute({
  operationId: 'takeThemeReview',
  surface: 'platform',
  method: 'POST',
  path: `${REVIEWS_PATH}/{submissionId}/actions/take`,
  summary: 'Take a theme to review it',
  description: 'Also from somebody else who has it. 409 once it is decided or replaced.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'theme_submission.taken',
  params: reviewParams,
  responses: { 200: ThemeReview, ...refusals, 409: Problem },
});

export const decideThemeReview = defineRoute({
  operationId: 'decideThemeReview',
  surface: 'platform',
  method: 'POST',
  path: `${REVIEWS_PATH}/{submissionId}/actions/decide`,
  summary: 'Accept a theme, or send it back',
  description:
    'Accepting records the review; the theme reaches stores with a release of the platform that ' +
    'has it. 409 once it is decided or replaced.',
  tags: reviewTags,
  staff: reviewers,
  audit: 'theme_submission.decided',
  params: reviewParams,
  body: z
    .object({
      outcome: z.enum(['accepted', 'returned']),
      note: z.string().trim().min(3).max(4000).meta({ description: 'For the partner to read.' }),
    })
    .meta({ id: 'DecideThemeReviewRequest' }),
  responses: { 200: ThemeReview, ...refusals, 409: Problem, 422: Problem },
});

export const THEME_REVIEW_ROUTES = Object.freeze([
  listThemeReviews,
  getThemeReview,
  takeThemeReview,
  decideThemeReview,
] as const);

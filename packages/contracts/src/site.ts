// What the platform's own site shows and counts (P7-WP9): the plans and themes on offer, for
// everybody, and the first two steps of the sign-up funnel, which happen before there is an account.
// Beside the Auth API, whose routes are the ones that are called without being anybody.
import { z } from 'zod';

import { Entitlements } from './entitlements.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

const amount = z.int().nonnegative();

export const listPublicPlans = defineRoute({
  operationId: 'listPublicPlans',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/plans',
  summary: 'List the plans on offer',
  description: 'For everybody, the cheapest first. Amounts are in minor units.',
  tags: ['Site'],
  responses: {
    200: z
      .object({
        trialDays: z.int().positive(),
        trialPlan: z.string().meta({ description: 'The plan whose features the trial has.' }),
        plans: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            currency: z.string().length(3),
            priceMonthly: amount,
            priceAnnual: amount,
            entitlements: Entitlements,
          }),
        ),
      })
      .meta({ id: 'PublicPlanList' }),
    429: Problem,
  },
});

export const listPublicThemes = defineRoute({
  operationId: 'listPublicThemes',
  surface: 'auth',
  method: 'GET',
  path: '/auth/v1/themes',
  summary: 'List the themes on offer',
  tags: ['Site'],
  query: z.object({ locale: z.string().trim().min(2).max(35).optional() }),
  responses: {
    200: z
      .object({
        data: z.array(
          z.object({
            slug: z.string(),
            name: z.string(),
            description: z.string(),
            styles: z.array(z.object({ slug: z.string(), colors: z.array(z.string()) })),
          }),
        ),
      })
      .meta({ id: 'PublicThemeList' }),
    422: Problem,
    429: Problem,
  },
});

/** What happens on the way to an account, before anybody is known. */
export const FUNNEL_STEPS = ['site_visited', 'sign_up_opened'] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

export const recordFunnelStep = defineRoute({
  operationId: 'recordFunnelStep',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/funnel-steps',
  summary: 'Count a step towards an account',
  description: 'Adds one to the day’s count and keeps nothing else: no address, no identifier.',
  tags: ['Site'],
  body: z.strictObject({ step: z.enum(FUNNEL_STEPS) }).meta({ id: 'FunnelStepRequest' }),
  responses: { 202: null, 422: Problem, 429: Problem },
});

export const SITE_ROUTES = Object.freeze([
  listPublicPlans,
  listPublicThemes,
  recordFunnelStep,
] as const);

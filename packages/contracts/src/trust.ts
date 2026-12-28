// Reports of abuse from everybody (P7.8.3; security §14): a shopper, the owner of a brand, a passer-by.
// Beside the Auth API, whose routes are the ones that a browser calls without being anybody.
// The console's contracts read from here, never the other way round: the admin has the form for
// everybody, and must not load what only platform staff call.
import { z } from 'zod';

import { EmailAddress } from './auth.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

export const ABUSE_REPORT_CATEGORIES = [
  'fraud',
  'counterfeit',
  'intellectual_property',
  'prohibited_goods',
  'illegal_content',
  'phishing',
  'spam',
  'other',
] as const;

/** What somebody says about a store, whoever writes it down. */
export const AbuseReportRequest = z.object({
  category: z.enum(ABUSE_REPORT_CATEGORIES),
  url: z.url({ protocol: /^https?$/ }).max(2000),
  details: z.string().trim().min(1).max(5000),
  reporterEmail: EmailAddress.nullable().default(null),
});

export const ReportAbuseRequest = AbuseReportRequest.meta({ id: 'ReportAbuseRequest' });

export const reportAbuse = defineRoute({
  operationId: 'reportAbuse',
  surface: 'auth',
  method: 'POST',
  path: '/auth/v1/abuse-reports',
  summary: 'Report a store',
  description:
    'For everybody. The answer is the same whether or not the address is one of a store. A few an ' +
    'hour from one address.',
  tags: ['Abuse reports'],
  body: ReportAbuseRequest,
  responses: { 202: null, 422: Problem, 429: Problem },
});

export const TRUST_ROUTES = Object.freeze([reportAbuse] as const);

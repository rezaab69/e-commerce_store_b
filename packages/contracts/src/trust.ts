// Reports of abuse from everybody (P7.8.3; security §14): a shopper, the owner of a brand, a passer-by.
// Beside the Auth API, whose routes are the ones that a browser calls without being anybody.
import { AbuseReportRequest } from './console.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';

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

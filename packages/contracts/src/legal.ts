// The platform's own legal documents (DAT-003; security §10; P7.6.4): which there are, their versions,
// and who has to accept them. A changed text gets a new version here, and from then on the admin asks
// for it again. The texts: `packages/i18n/src/legal/`.
import { z } from 'zod';

import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { OrganizationId } from './tenancy.ts';

/** The documents the platform publishes, in the order they are listed. */
export const LEGAL_DOCUMENTS = Object.freeze([
  'terms',
  'privacy',
  'dpa',
  'acceptable_use',
  'cookies',
  'sub_processors',
] as const);

export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];

/** The version of each text: the day it is from. */
export const LEGAL_VERSIONS: Readonly<Record<LegalDocument, string>> = Object.freeze({
  terms: '2026-12-27',
  privacy: '2026-12-27',
  dpa: '2026-12-27',
  acceptable_use: '2026-12-27',
  cookies: '2026-12-27',
  sub_processors: '2026-12-27',
});

/** What each person accepts for themselves. */
export const PERSONAL_AGREEMENTS = Object.freeze(['terms', 'privacy'] as const);

/** What an owner accepts for their organization, which is the controller of its shoppers' data. */
export const ORGANIZATION_AGREEMENTS = Object.freeze(['dpa'] as const);

export const AGREEMENT_DOCUMENTS = Object.freeze([
  ...PERSONAL_AGREEMENTS,
  ...ORGANIZATION_AGREEMENTS,
] as const);

export const Agreement = z
  .object({
    document: z.enum(AGREEMENT_DOCUMENTS),
    version: z.string().max(20).meta({ description: 'The day the text is from: `2026-12-27`.' }),
    organizationId: OrganizationId.nullable().meta({
      description: 'For whom an owner accepts it; `null` for what a person accepts themselves.',
    }),
  })
  .meta({ id: 'Agreement' });

const AcceptAgreementsRequest = z
  .object({
    // Every document of a person, and one of each organization they may own.
    agreements: z.array(Agreement).min(1).max(110),
  })
  .meta({ id: 'AcceptAgreementsRequest' });

export const acceptAgreements = defineRoute({
  operationId: 'acceptAgreements',
  surface: 'admin',
  method: 'POST',
  path: '/admin/v1/agreements',
  summary: 'Accept legal documents',
  description:
    'Records that the caller accepts the texts, with the time and from where. `GET /me` lists what ' +
    'is still to accept. Only an owner accepts for an organization (`404` otherwise); a version ' +
    'that is no longer the current one answers `409`. Accepting twice changes nothing.',
  tags: ['Account'],
  permission: 'account',
  audit: 'agreement.accepted',
  body: AcceptAgreementsRequest,
  responses: { 204: null, 401: Problem, 404: Problem, 409: Problem, 422: Problem },
});

export const LEGAL_ROUTES = Object.freeze([acceptAgreements] as const);

// A store's policies (API design §10.2, §10.3; CNT-005): refund, privacy, terms of service and
// shipping. Each is one versioned resource named by its type, empty until the merchant writes it.
// Shoppers see one at `/policies/{type}` once it has text, and the footer and the checkout link to
// it from then on. A starter template is a text to begin with, in the store's language.
import { z } from 'zod';

import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Policies'];

/** In the order they are listed everywhere. */
export const POLICY_TYPES = ['refund', 'privacy', 'terms', 'shipping'] as const;

export type PolicyType = (typeof POLICY_TYPES)[number];

export const POLICY_BODY_MAX_LENGTH = 100_000;

export const PolicyTypeName = z.enum(POLICY_TYPES);

const isWritten = z.boolean().meta({
  description: 'Whether it has text: only then do shoppers see it.',
});

const updatedAt = z.iso
  .datetime({ offset: false, precision: 3 })
  .nullable()
  .meta({ description: '`null` for a policy nobody has saved yet.' });

export const Policy = z
  .object({
    type: PolicyTypeName,
    bodyHtml: z.string().meta({ description: 'Sanitized rich text (security §6.1).' }),
    isWritten,
    version: z.int().positive().meta({ description: '1 until it is saved for the first time.' }),
    updatedAt,
  })
  .meta({ id: 'Policy', description: 'A policy of a store (CNT-005).' });

const PolicyList = z
  .object({
    data: z
      .array(z.object({ type: PolicyTypeName, isWritten, updatedAt }).meta({ id: 'PolicySummary' }))
      .meta({ description: 'Every type, in a fixed order.' }),
  })
  .meta({ id: 'PolicyList' });

const PolicyTemplate = z.object({ type: PolicyTypeName, bodyHtml: z.string() }).meta({
  id: 'PolicyTemplate',
  description:
    'A text to begin with, in the store’s language where the platform has it and in English ' +
    'otherwise. It names the business as Settings → General does; what is missing there stands ' +
    'in square brackets. It is an example and not legal advice.',
});

export const ReplacePolicyRequest = z
  .strictObject({
    bodyHtml: z.string().max(POLICY_BODY_MAX_LENGTH).meta({
      description: 'Rich text, sanitized when stored. Without any text the policy is taken down.',
    }),
  })
  .meta({ id: 'ReplacePolicyRequest' });

const storeParams = z.object({ storeId: StoreId });
const policyParams = storeParams.extend({ policyType: PolicyTypeName });

const POLICIES_PATH = '/admin/v1/stores/{storeId}/policies';
const ONE_POLICY_PATH = `${POLICIES_PATH}/{policyType}`;

export const listPolicies = defineRoute({
  operationId: 'listPolicies',
  surface: 'admin',
  method: 'GET',
  path: POLICIES_PATH,
  summary: 'List the policies',
  description: 'Every type, and whether the store has written it.',
  tags,
  permission: 'content:read',
  params: storeParams,
  responses: { 200: PolicyList, 401: Problem, 403: Problem, 404: Problem },
});

export const getPolicy = defineRoute({
  operationId: 'getPolicy',
  surface: 'admin',
  method: 'GET',
  path: ONE_POLICY_PATH,
  summary: 'Get a policy',
  description: 'One that was never saved is answered empty, at version 1.',
  tags,
  permission: 'content:read',
  versioned: true,
  params: policyParams,
  responses: { 200: Policy, 401: Problem, 403: Problem, 404: Problem },
});

export const replacePolicy = defineRoute({
  operationId: 'replacePolicy',
  surface: 'admin',
  method: 'PUT',
  path: ONE_POLICY_PATH,
  summary: 'Replace a policy',
  description:
    'Needs `If-Match`. Without any text the policy is taken down. Shoppers see the change at once.',
  tags,
  permission: 'content:write',
  audit: 'policy.updated',
  versioned: true,
  params: policyParams,
  body: ReplacePolicyRequest,
  responses: {
    200: Policy,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(Policy),
    422: Problem,
  },
});

export const getPolicyTemplate = defineRoute({
  operationId: 'getPolicyTemplate',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_POLICY_PATH}/template`,
  summary: 'Get a policy’s starter template',
  description: 'Nothing is saved.',
  tags,
  permission: 'content:write',
  params: policyParams,
  responses: { 200: PolicyTemplate, 401: Problem, 403: Problem, 404: Problem },
});

export const POLICY_ROUTES = Object.freeze([
  listPolicies,
  getPolicy,
  replacePolicy,
  getPolicyTemplate,
]);

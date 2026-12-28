// API tokens in the Admin API (API design §4; API-004; ADR-026): what a merchant's own programs send
// to act on one store, with the permissions chosen for them. A token's secret is answered once, when
// it is made or rotated, and only its hash is stored. A token belongs to the store and not to the
// person who made it, so it goes on working when they leave; it can do nothing that only a person may
// (`PERSON_ONLY_PERMISSIONS`).
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { API_TOKEN_PERMISSIONS } from './permissions.ts';
import { Problem } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['API tokens'];

const ApiTokenId = typeIdSchema('apiToken');

export const API_TOKEN_NAME_MAX = 100;

/** How many tokens a store may have in use: one per integration, with room to spare. */
export const API_TOKENS_MAX = 25;

/** The value clients send: `Authorization: Bearer sbt_…`. The prefix lets scanners find leaks. */
export const API_TOKEN_PATTERN = /^sbt_[A-Za-z0-9_-]{43}$/;

/** The longest life a token can be given, in days; without one it works until it is revoked. */
export const API_TOKEN_DAYS_MAX = 365;

/** How long the secret before may go on working after a rotation, in hours: up to a week. */
export const API_TOKEN_OVERLAP_HOURS_MAX = 168;

/** How far back the use of a token is known, in days. */
export const API_TOKEN_USAGE_DAYS = 90;

const Moment = z.iso.datetime({ offset: false, precision: 3 });

const TokenPermission = z.enum(API_TOKEN_PERMISSIONS);

const Permissions = z
  .array(TokenPermission)
  .min(1)
  .max(API_TOKEN_PERMISSIONS.length)
  .meta({ description: 'What the token may do; only what the caller may do too.' });

const Name = z.string().trim().min(1).max(API_TOKEN_NAME_MAX);

export const ApiToken = z
  .object({
    id: ApiTokenId,
    name: z.string(),
    permissions: z.array(z.string()),
    hint: z.string().meta({
      description: 'The last four characters of the secret, to tell tokens apart.',
      examples: ['x7Qa'],
    }),
    createdBy: z
      .object({ userId: typeIdSchema('user'), name: z.string() })
      .nullable()
      .meta({ description: 'Null once the account is gone.' }),
    createdAt: Moment,
    lastUsedAt: Moment.nullable().meta({ description: 'Up to a minute behind.' }),
    expiresAt: Moment.nullable().meta({ description: 'Null for a token without an end.' }),
    previousSecretExpiresAt: Moment.nullable().meta({
      description: 'Until when the secret before the last rotation works; null when it does not.',
    }),
  })
  .meta({ id: 'ApiToken' });

const ApiTokenList = z
  .object({ data: z.array(ApiToken) })
  .meta({ id: 'ApiTokenList', description: 'The tokens in use or expired, oldest first.' });

const ApiTokenWithSecret = z
  .object({
    token: ApiToken,
    secret: z.string().meta({
      description: 'Send it as `Authorization: Bearer`. It is answered this once and not stored.',
    }),
  })
  .meta({ id: 'ApiTokenWithSecret' });

export const CreateApiTokenRequest = z
  .strictObject({
    name: Name,
    permissions: Permissions,
    expiresInDays: z.int().min(1).max(API_TOKEN_DAYS_MAX).nullable().default(null),
  })
  .meta({ id: 'CreateApiTokenRequest' });

const UpdateApiTokenRequest = z
  .strictObject({ name: Name.optional(), permissions: Permissions.optional() })
  .meta({ id: 'UpdateApiTokenRequest', description: 'What is left out stays as it is.' });

const RotateApiTokenRequest = z
  .strictObject({
    overlapHours: z.int().min(0).max(API_TOKEN_OVERLAP_HOURS_MAX).default(24).meta({
      description: 'How long the secret in use now still works; 0 ends it at once.',
    }),
  })
  .meta({ id: 'RotateApiTokenRequest' });

const Counts = {
  requests: z.int(),
  refused: z.int().meta({ description: 'Answers of 4xx, those over the limit apart.' }),
  rateLimited: z.int().meta({ description: 'Answers of 429.' }),
  failed: z.int().meta({ description: 'Answers of 5xx.' }),
};

const DeprecationNotice = z
  .object({ since: z.iso.date(), sunset: z.iso.date(), replacedBy: z.string().nullable() })
  .meta({ id: 'DeprecationNotice' });

const ApiTokenUsage = z
  .object({
    from: z.iso.date(),
    to: z.iso.date(),
    days: z.array(z.object({ day: z.iso.date(), ...Counts })).meta({
      description: 'Every day of the period in UTC, those without a request included.',
    }),
    operations: z
      .array(
        z.object({
          operationId: z.string(),
          ...Counts,
          lastUsedOn: z.iso.date(),
          deprecated: DeprecationNotice.nullable().meta({
            description: 'Set for an operation that will go: change the client before the sunset.',
          }),
        }),
      )
      .meta({ description: 'What the token called, the most used first.' }),
  })
  .meta({ id: 'ApiTokenUsage' });

const storeParams = z.object({ storeId: StoreId });
const tokenParams = storeParams.extend({ apiTokenId: ApiTokenId });
const TOKENS_PATH = '/admin/v1/stores/{storeId}/api-tokens';
const ONE_TOKEN_PATH = `${TOKENS_PATH}/{apiTokenId}` as const;
const refusals = { 401: Problem, 403: Problem, 404: Problem };

export const listApiTokens = defineRoute({
  operationId: 'listApiTokens',
  surface: 'admin',
  method: 'GET',
  path: TOKENS_PATH,
  summary: 'List API tokens',
  tags,
  permission: 'apps:manage',
  params: storeParams,
  responses: { 200: ApiTokenList, ...refusals },
});

export const createApiToken = defineRoute({
  operationId: 'createApiToken',
  surface: 'admin',
  method: 'POST',
  path: TOKENS_PATH,
  summary: 'Create an API token',
  description:
    `A store has at most ${String(API_TOKENS_MAX)}; one more answers 409. The plan has to include ` +
    '`api.access`.',
  tags,
  permission: 'apps:manage',
  audit: 'api_token.created',
  stepUp: true,
  idempotency: 'never',
  params: storeParams,
  body: CreateApiTokenRequest,
  responses: { 201: ApiTokenWithSecret, ...refusals, 409: Problem, 422: Problem },
});

export const updateApiToken = defineRoute({
  operationId: 'updateApiToken',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_TOKEN_PATH,
  summary: 'Rename an API token or change its permissions',
  description: 'The secret stays, and the next request with it has the new permissions.',
  tags,
  permission: 'apps:manage',
  audit: 'api_token.updated',
  stepUp: true,
  params: tokenParams,
  body: UpdateApiTokenRequest,
  responses: { 200: ApiToken, ...refusals, 422: Problem },
});

export const rotateApiToken = defineRoute({
  operationId: 'rotateApiToken',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_TOKEN_PATH}/rotate`,
  summary: 'Give an API token a new secret',
  description:
    'The secret in use goes on working for `overlapHours`, so that the client can be changed ' +
    'without a pause. One from an earlier rotation ends now. An expired token answers 409.',
  tags,
  permission: 'apps:manage',
  audit: 'api_token.rotated',
  stepUp: true,
  idempotency: 'never',
  params: tokenParams,
  body: RotateApiTokenRequest,
  responses: { 200: ApiTokenWithSecret, ...refusals, 409: Problem, 422: Problem },
});

export const revokeApiToken = defineRoute({
  operationId: 'revokeApiToken',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_TOKEN_PATH,
  summary: 'Revoke an API token',
  description:
    'Its next request is refused. It asks for no proof of who is there, and works while the store ' +
    'is out of service: ending a leaked token must not wait.',
  tags,
  permission: 'apps:manage',
  audit: 'api_token.revoked',
  worksWhile: 'closed',
  params: tokenParams,
  responses: { 204: null, ...refusals },
});

export const getApiTokenUsage = defineRoute({
  operationId: 'getApiTokenUsage',
  surface: 'admin',
  method: 'GET',
  path: `${ONE_TOKEN_PATH}/usage`,
  summary: 'Get the use of an API token',
  description:
    'How much it called and what, by day; up to a minute behind. An operation that will go is ' +
    `marked. Kept for ${String(API_TOKEN_USAGE_DAYS)} days.`,
  tags,
  permission: 'apps:manage',
  params: tokenParams,
  query: z.object({ days: z.coerce.number().int().min(1).max(API_TOKEN_USAGE_DAYS).default(30) }),
  responses: { 200: ApiTokenUsage, ...refusals, 422: Problem },
});

export const API_TOKEN_ROUTES = Object.freeze([
  listApiTokens,
  createApiToken,
  updateApiToken,
  rotateApiToken,
  revokeApiToken,
  getApiTokenUsage,
] as const);

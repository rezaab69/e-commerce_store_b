// The token endpoint of apps (RFC 6749, RFC 7009; ADR-027): spoken with the names and the errors of
// the standard, so that ordinary client libraries work. It takes a form or JSON, and the client's
// secret in the body or as `Basic`.
import { z } from 'zod';

import { Problem } from './problem.ts';
import { registerProblemSchema } from './problem-schemas.ts';
import { defineRoute } from './route.ts';

const tags = ['OAuth'];

/** `Authorization: Bearer sba_…`: what an app sends to the Admin API. */
export const APP_ACCESS_TOKEN_PATTERN = /^sba_[A-Za-z0-9_-]{43}$/;
/** A code or a refresh token: the store's UUID, then the secret. */
export const APP_CODE_PATTERN = /^sbc_([0-9a-f]{32})_[A-Za-z0-9_-]{43}$/;
export const APP_REFRESH_TOKEN_PATTERN = /^sbr_([0-9a-f]{32})_[A-Za-z0-9_-]{43}$/;
export const APP_SECRET_PATTERN = /^sbs_[A-Za-z0-9_-]{43}$/;

export const APP_CODE_SECONDS = 60;
export const APP_ACCESS_TOKEN_SECONDS = 60 * 60;
export const APP_REFRESH_TOKEN_DAYS = 90;
/** How long a refresh token that was replaced still answers, for an app that got no reply. */
export const APP_REFRESH_GRACE_SECONDS = 120;
export const APP_SESSION_TOKEN_SECONDS = 60;

/** RFC 6749 §5.2. */
export const OAUTH_ERRORS = [
  'invalid_request',
  'invalid_client',
  'invalid_grant',
  'unauthorized_client',
  'unsupported_grant_type',
  'invalid_scope',
] as const;

export type OAuthError = (typeof OAUTH_ERRORS)[number];

const OAuthProblem = registerProblemSchema(
  Problem.extend({ error: z.enum(OAUTH_ERRORS), error_description: z.string() }).meta({
    id: 'OAuthProblem',
    description: 'The error of RFC 6749 §5.2, with our problem details beside it.',
  }),
);

const Text = z.string().max(2_000);

const client = { client_id: Text.optional(), client_secret: Text.optional() };

const TokenRequest = z
  .object({
    grant_type: z
      .string()
      .max(100)
      .meta({ examples: ['authorization_code', 'refresh_token'] }),
    code: Text.optional(),
    redirect_uri: Text.optional(),
    code_verifier: Text.optional(),
    refresh_token: Text.optional(),
    ...client,
  })
  .meta({ id: 'TokenRequest' });

const TokenResponse = z
  .object({
    access_token: z.string(),
    token_type: z.literal('Bearer'),
    expires_in: z.int(),
    refresh_token: z.string(),
    scope: z.string().meta({ description: 'What the app may do, by spaces.' }),
    store_id: z.string().meta({ description: 'The store, for the paths of the Admin API.' }),
  })
  .meta({ id: 'TokenResponse' });

export const createAppToken = defineRoute({
  operationId: 'createAppToken',
  surface: 'oauth',
  method: 'POST',
  path: '/oauth/v1/token',
  summary: 'Trade a code or a refresh token for tokens',
  description:
    'The access token works for an hour. A refresh token works once: the answer holds the next ' +
    'one, and using an old one again ends all of them.',
  tags,
  body: TokenRequest,
  responses: { 200: TokenResponse, 400: OAuthProblem, 401: OAuthProblem, 422: Problem },
});

export const revokeAppToken = defineRoute({
  operationId: 'revokeAppToken',
  surface: 'oauth',
  method: 'POST',
  path: '/oauth/v1/revoke',
  summary: 'End the tokens of an installation',
  description: 'With its refresh token. A token that is unknown or over answers the same.',
  tags,
  body: z.object({ token: Text, ...client }).meta({ id: 'RevokeTokenRequest' }),
  responses: {
    200: z.object({}).meta({ id: 'TokenRevoked' }),
    400: OAuthProblem,
    401: OAuthProblem,
    422: Problem,
  },
});

export const OAUTH_ROUTES = Object.freeze([createAppToken, revokeAppToken] as const);

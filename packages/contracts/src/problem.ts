// Problem details (RFC 9457), the body of every error response (API design §7).
import { type AppError, ERROR_CODES, type ErrorCode } from '@sb/core';
import { z } from 'zod';

import { registerProblemSchema } from './problem-schemas.ts';
import type { HttpStatus } from './route.ts';

export { isProblemSchema } from './problem-schemas.ts';

export const FieldIssue = z
  .object({
    path: z.string().meta({
      description:
        'Where the field is, for example `variants[0].price.amount`; empty for the whole body.',
    }),
    code: z.string().meta({ description: 'Why it is invalid, for example `too_small`.' }),
    message: z.string(),
  })
  .meta({ id: 'FieldIssue', description: 'One invalid input field.' });

export type FieldIssue = z.output<typeof FieldIssue>;

export const Problem = z
  .object({
    type: z.string().meta({ description: 'A URI that identifies and documents the problem type.' }),
    title: z.string(),
    status: z.int().min(400).max(599),
    code: z.enum(ERROR_CODES).meta({ description: 'Stable and machine-readable.' }),
    detail: z.string(),
    requestId: z.string().meta({ description: 'Identifies the request in the logs.' }),
    errors: z.array(FieldIssue),
    meta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).meta({
      description: 'Facts about the failure, for example the `entitlement` a plan lacks.',
    }),
  })
  .meta({ id: 'Problem', description: 'RFC 9457 problem details (API design §7).' });

export type Problem = z.output<typeof Problem>;

registerProblemSchema(Problem);

/**
 * The 412 of a change to a versioned resource (API design §6.2): problem details with the
 * resource's current state, so that the client can show the conflict, and its `ETag`.
 */
export function versionConflictOf<T extends z.ZodType>(
  current: T,
): z.ZodObject<(typeof Problem)['shape'] & { current: T }> {
  return registerProblemSchema(
    Problem.extend({ current }).meta({
      description: 'Problem details (`version_conflict`) with the current state of the resource.',
    }),
  );
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** The one HTTP status of each error code. */
export const ERROR_STATUS: Readonly<Record<ErrorCode, HttpStatus>> = Object.freeze({
  bad_request: 400,
  unauthenticated: 401,
  payment_failed: 402,
  forbidden: 403,
  plan_limit_exceeded: 403,
  store_out_of_service: 403,
  mfa_required: 401,
  mfa_enrollment_required: 403,
  reauthentication_required: 403,
  not_found: 404,
  conflict: 409,
  idempotency_conflict: 409,
  insufficient_stock: 409,
  cart_locked: 409,
  version_conflict: 412,
  precondition_required: 428,
  payload_too_large: 413,
  unsupported_media_type: 415,
  validation_error: 422,
  discount_not_applicable: 422,
  rate_limited: 429,
  internal_error: 500,
  provider_unavailable: 503,
});

export const ERROR_TITLE: Readonly<Record<ErrorCode, string>> = Object.freeze({
  bad_request: 'Bad request',
  unauthenticated: 'Authentication required',
  payment_failed: 'Payment failed',
  forbidden: 'Forbidden',
  plan_limit_exceeded: 'Plan limit exceeded',
  store_out_of_service: 'Store out of service',
  mfa_required: 'Second factor required',
  mfa_enrollment_required: 'Second factor not set up',
  reauthentication_required: 'Confirm it is you',
  not_found: 'Not found',
  conflict: 'Conflict',
  idempotency_conflict: 'Idempotency key reused',
  insufficient_stock: 'Insufficient stock',
  cart_locked: 'Cart locked',
  version_conflict: 'Version conflict',
  precondition_required: 'Precondition required',
  payload_too_large: 'Payload too large',
  unsupported_media_type: 'Unsupported media type',
  validation_error: 'Validation failed',
  discount_not_applicable: 'Discount not applicable',
  rate_limited: 'Too many requests',
  internal_error: 'Internal error',
  provider_unavailable: 'Provider unavailable',
});

export interface ProblemOptions {
  /** The identifier of the request that failed, also in its `X-Request-Id` header. */
  readonly requestId: string;
  /** The documentation of error types; the code is appended: `<typeBaseUrl>/<code>`. */
  readonly typeBaseUrl: string;
}

/** The problem details of an expected failure; its message, issues and meta are client-safe. */
export function toProblem(error: AppError, { requestId, typeBaseUrl }: ProblemOptions): Problem {
  return {
    type: `${typeBaseUrl.replace(/\/+$/, '')}/${error.code}`,
    title: ERROR_TITLE[error.code],
    status: ERROR_STATUS[error.code],
    code: error.code,
    detail: error.message,
    requestId,
    errors: error.issues.map(({ path, code, message }) => ({ path, code, message })),
    meta: { ...error.meta },
  };
}

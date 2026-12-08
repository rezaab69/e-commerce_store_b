import { appError, ERROR_CODES, validationError } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { ERROR_STATUS, ERROR_TITLE, Problem, toProblem } from './problem.ts';

const options = { requestId: 'req_01jd2k9v5x', typeBaseUrl: 'https://docs.example.test/errors/' };

describe('ERROR_STATUS', () => {
  it('maps every error code to the status of API design §7', () => {
    expect(Object.keys(ERROR_STATUS).toSorted()).toEqual(ERROR_CODES.toSorted());
    expect(ERROR_STATUS).toMatchObject({
      bad_request: 400,
      unauthenticated: 401,
      payment_failed: 402,
      forbidden: 403,
      plan_limit_exceeded: 403,
      not_found: 404,
      conflict: 409,
      idempotency_conflict: 409,
      version_conflict: 412,
      precondition_required: 428,
      payload_too_large: 413,
      unsupported_media_type: 415,
      validation_error: 422,
      rate_limited: 429,
      internal_error: 500,
      provider_unavailable: 503,
    });
  });

  it('gives every code a title', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_TITLE[code].length).toBeGreaterThan(0);
    }
  });
});

describe('toProblem', () => {
  it('builds the problem details of an expected failure', () => {
    const problem = toProblem(
      validationError([
        {
          path: 'variants[0].price.amount',
          code: 'too_small',
          message: 'Must be zero or greater.',
        },
      ]),
      options,
    );

    expect(problem).toEqual({
      type: 'https://docs.example.test/errors/validation_error',
      title: 'Validation failed',
      status: 422,
      code: 'validation_error',
      detail: 'One or more fields are invalid.',
      requestId: 'req_01jd2k9v5x',
      errors: [
        {
          path: 'variants[0].price.amount',
          code: 'too_small',
          message: 'Must be zero or greater.',
        },
      ],
      meta: {},
    });
    expect(Problem.parse(problem)).toEqual(problem);
  });

  it('names the facts of the failure, such as the entitlement a plan lacks', () => {
    const problem = toProblem(
      appError('plan_limit_exceeded', 'The plan does not include this.', {
        meta: { entitlement: 'custom_domains' },
      }),
      options,
    );

    expect(problem.status).toBe(403);
    expect(problem.errors).toEqual([]);
    expect(problem.meta).toEqual({ entitlement: 'custom_domains' });
  });
});

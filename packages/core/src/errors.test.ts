import { describe, expect, it } from 'vitest';

import {
  appError,
  assertNever,
  ERROR_CODES,
  type FieldIssue,
  invariant,
  InvariantError,
  notFoundError,
  validationError,
} from './errors.ts';

describe('ERROR_CODES', () => {
  it('lists exactly the problem codes of API design §7', () => {
    expect(ERROR_CODES.toSorted()).toEqual([
      'bad_request',
      'cart_locked',
      'conflict',
      'discount_not_applicable',
      'forbidden',
      'idempotency_conflict',
      'insufficient_stock',
      'internal_error',
      'mfa_enrollment_required',
      'mfa_required',
      'not_found',
      'payload_too_large',
      'payment_failed',
      'plan_limit_exceeded',
      'precondition_required',
      'provider_unavailable',
      'rate_limited',
      'reauthentication_required',
      'store_out_of_service',
      'unauthenticated',
      'unsupported_media_type',
      'validation_error',
      'version_conflict',
    ]);
  });

  it('uses unique lower snake_case codes', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    for (const code of ERROR_CODES) {
      expect(code).toMatch(/^[a-z]+(_[a-z]+)*$/);
    }
  });
});

describe('appError', () => {
  it('defaults to no issues and no metadata', () => {
    expect(appError('conflict', 'The handle is already taken.')).toEqual({
      code: 'conflict',
      message: 'The handle is already taken.',
      issues: [],
      meta: {},
    });
  });

  it('carries issues and metadata', () => {
    const error = appError('plan_limit_exceeded', 'The plan allows 2 staff accounts.', {
      meta: { entitlement: 'staff_accounts', limit: 2 },
    });
    expect(error.meta).toEqual({ entitlement: 'staff_accounts', limit: 2 });
  });

  it('is immutable and does not share the arrays it receives', () => {
    const issues: FieldIssue[] = [{ path: 'title', code: 'too_short', message: 'Too short.' }];
    const error = appError('validation_error', 'Invalid.', { issues });
    issues.push({ path: 'handle', code: 'invalid', message: 'Invalid.' });
    expect(error.issues).toHaveLength(1);
    expect(Object.isFrozen(error)).toBe(true);
    expect(Object.isFrozen(error.issues)).toBe(true);
    expect(Object.isFrozen(error.meta)).toBe(true);
  });
});

describe('notFoundError', () => {
  it('names the resource without saying whether it exists elsewhere', () => {
    expect(notFoundError('Product')).toEqual(appError('not_found', 'Product not found.'));
  });
});

describe('validationError', () => {
  const issues = [
    { path: 'variants[0].price.amount', code: 'too_small', message: 'Must be zero or greater.' },
  ];

  it('carries the field issues with a default message', () => {
    expect(validationError(issues)).toEqual(
      appError('validation_error', 'One or more fields are invalid.', { issues }),
    );
  });

  it('accepts a specific message', () => {
    expect(validationError(issues, 'The variant is invalid.').message).toBe(
      'The variant is invalid.',
    );
  });
});

describe('invariant', () => {
  it('does nothing when the condition holds', () => {
    expect(() => {
      invariant(true, 'unused');
    }).not.toThrow();
  });

  it('throws an InvariantError when the condition fails', () => {
    expect(() => {
      invariant(false, 'Stock went negative');
    }).toThrow(new InvariantError('Stock went negative'));
  });
});

describe('assertNever', () => {
  it('throws an InvariantError naming the unexpected value', () => {
    expect(() => assertNever('refunded' as never)).toThrow(InvariantError);
    expect(() => assertNever('refunded' as never)).toThrow('Unexpected value: refunded');
  });

  it('names its error class', () => {
    expect(new InvariantError('x').name).toBe('InvariantError');
  });
});

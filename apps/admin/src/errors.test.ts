import { ApiError } from '@sb/api-client';
import { describe, expect, it, vi } from 'vitest';

import { networkError, problem } from '../test/fake-api.ts';
import {
  applyFieldIssues,
  isTransient,
  isUnauthenticated,
  messageKeyOf,
  problemCodeOf,
  problemMeta,
  sortKeyOf,
} from './errors.ts';

describe('reading a failed call', () => {
  it('reads the problem of an API error, and nothing of another error', () => {
    const error = problem(409, { code: 'conflict', meta: { reason: 'already_member' } });
    expect(problemCodeOf(error)).toBe('conflict');
    expect(problemMeta(error, 'reason')).toBe('already_member');
    expect(problemCodeOf(new Error('x'))).toBeNull();
    expect(problemMeta(new Error('x'), 'reason')).toBeUndefined();
    expect(isUnauthenticated(problem(401))).toBe(true);
    expect(isUnauthenticated(problem(403))).toBe(false);
  });

  it('tries again only what may succeed unchanged', () => {
    expect(isTransient(networkError())).toBe(true);
    expect(isTransient(problem(503))).toBe(true);
    expect(isTransient(problem(429))).toBe(true);
    expect(isTransient(problem(422))).toBe(false);
    expect(isTransient(new Error('x'))).toBe(false);
    expect(
      isTransient(new ApiError('bad', { kind: 'contract', operationId: 'x', status: 200 })),
    ).toBe(false);
  });

  it('turns codes into catalog keys', () => {
    expect(messageKeyOf('too_small')).toBe('tooSmall');
    expect(messageKeyOf('weight_unit_mismatch')).toBe('weightUnitMismatch');
    expect(messageKeyOf('taken')).toBe('taken');
  });

  it('types the key it makes, so a typed catalog call checks it', () => {
    const key: 'outOfStock' = messageKeyOf('out_of_stock');
    expect(key).toBe('outOfStock');
  });

  it('turns list sorts into catalog keys, descending ones with Desc', () => {
    const descending: 'updatedAtDesc' = sortKeyOf('-updatedAt');
    expect(descending).toBe('updatedAtDesc');
    expect(sortKeyOf('title')).toBe('title');
    expect(sortKeyOf('-title')).toBe('titleDesc');
  });
});

describe('applyFieldIssues', () => {
  it('puts issues on their fields, focusing the first, and returns the rest', () => {
    const setError = vi.fn();
    const error = problem(422, {
      errors: [
        { path: 'handle', code: 'reserved', message: 'Reserved.' },
        { path: 'name', code: 'too_small', message: 'Too short.' },
        { path: 'secret', code: 'invalid', message: 'No.' },
      ],
    });

    const rest = applyFieldIssues<{ handle: string; name: string }>(error, setError, [
      'handle',
      'name',
    ]);

    expect(setError.mock.calls).toEqual([
      [
        'handle',
        { type: 'reserved', message: 'Reserved.', types: { server: true } },
        { shouldFocus: true },
      ],
      [
        'name',
        { type: 'too_small', message: 'Too short.', types: { server: true } },
        { shouldFocus: false },
      ],
    ]);
    expect(rest).toEqual([{ path: 'secret', code: 'invalid', message: 'No.' }]);
    expect(applyFieldIssues(new Error('x'), setError, [])).toEqual([]);
  });
});

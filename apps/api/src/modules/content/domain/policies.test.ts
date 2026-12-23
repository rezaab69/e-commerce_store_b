import { POLICY_TYPES as CONTRACT_TYPES } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { hasText, POLICY_TYPES } from './policies.ts';

describe('policies', () => {
  it('have the types of the contract', () => {
    expect(POLICY_TYPES).toEqual(CONTRACT_TYPES);
  });

  it.each([
    ['', false],
    ['<p></p>', false],
    ['<p>&nbsp;<br> </p><hr>', false],
    ['<p>Send it back.</p>', true],
    ['&lt;', true],
  ])('%j has text: %s', (html, expected) => {
    expect(hasText(html)).toBe(expected);
  });
});

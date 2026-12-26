import { describe, expect, it } from 'vitest';

import { usageLevelOf } from './usage.ts';

describe('usageLevelOf (BIL-006)', () => {
  it.each([
    [0, 10, 'ok'],
    [7, 10, 'ok'],
    [8, 10, 'near'],
    [9, 10, 'near'],
    [10, 10, 'reached'],
    [11, 10, 'over'],
    [4, 5, 'near'],
    [1, 1, 'reached'],
    [1, 2, 'ok'],
    [0, 0, 'ok'],
    [1, 0, 'over'],
    [1_000_000, null, 'ok'],
  ] as const)('%d of %s is %s', (used, limit, level) => {
    expect(usageLevelOf(used, limit)).toBe(level);
  });
});

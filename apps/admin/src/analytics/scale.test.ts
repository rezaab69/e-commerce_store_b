import { describe, expect, it } from 'vitest';

import { changeBps } from './scale.ts';

describe('a change', () => {
  it('is a share of what was before, and none of nothing', () => {
    expect(changeBps(150, 100)).toBe(5_000);
    expect(changeBps(50, 100)).toBe(-5_000);
    expect(changeBps(0, 100)).toBe(-10_000);
    expect(changeBps(5, 0)).toBeNull();
  });
});

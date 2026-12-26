import { describe, expect, it } from 'vitest';

import { axisTicks, changeBps } from './scale.ts';

describe('the axis of a chart', () => {
  it.each([
    [0, [0, 1]],
    [3, [0, 1, 2, 3]],
    [7, [0, 2, 4, 6, 8]],
    [97, [0, 50, 100]],
    [1_830, [0, 500, 1_000, 1_500, 2_000]],
    [40_000, [0, 10_000, 20_000, 30_000, 40_000]],
  ])('for %d has round numbers', (largest, ticks) => {
    expect(axisTicks(largest)).toEqual(ticks);
  });
});

describe('a change', () => {
  it('is a share of what was before, and none of nothing', () => {
    expect(changeBps(150, 100)).toBe(5_000);
    expect(changeBps(50, 100)).toBe(-5_000);
    expect(changeBps(0, 100)).toBe(-10_000);
    expect(changeBps(5, 0)).toBeNull();
  });
});

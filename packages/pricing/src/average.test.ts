import { money } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { averageMoney } from './money.ts';

describe('an average amount', () => {
  it('is rounded half up to a minor unit', () => {
    expect(averageMoney(money(1_000, 'EUR'), 3)).toEqual(money(333, 'EUR'));
    expect(averageMoney(money(5, 'JPY'), 2)).toEqual(money(3, 'JPY'));
    expect(averageMoney(money(0, 'EUR'), 4)).toEqual(money(0, 'EUR'));
  });

  it('is nothing for nobody, and an error for no number', () => {
    expect(averageMoney(money(0, 'EUR'), 0)).toBeNull();
    expect(() => averageMoney(money(1, 'EUR'), 1.5)).toThrow(RangeError);
    expect(() => averageMoney(money(1, 'EUR'), -1)).toThrow(RangeError);
  });
});

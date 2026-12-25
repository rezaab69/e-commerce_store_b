import { describe, expect, it } from 'vitest';

import { daysIn } from './store-days.ts';

describe('a range of days', () => {
  it('counts both its ends', () => {
    expect(daysIn({ from: '2026-12-25', to: '2026-12-25' })).toBe(1);
    expect(daysIn({ from: '2026-01-01', to: '2026-12-31' })).toBe(365);
    expect(daysIn({ from: '2026-12-26', to: '2026-12-25' })).toBe(0);
  });
});

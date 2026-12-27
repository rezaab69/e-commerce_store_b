import { describe, expect, it } from 'vitest';

import { isAppCode, isRecentlyAuthenticated } from './second-factor.ts';

describe('the second factor (IDN-009)', () => {
  it('knows an app’s code from a recovery code', () => {
    expect(isAppCode('123 456')).toBe(true);
    expect(isAppCode('7KQ4M-X2PRT')).toBe(false);
  });

  it('counts a proof for fifteen minutes', () => {
    const at = new Date('2027-01-10T10:00:00.000Z');
    expect(isRecentlyAuthenticated(at, new Date('2027-01-10T10:14:59.999Z'))).toBe(true);
    expect(isRecentlyAuthenticated(at, new Date('2027-01-10T10:15:00.000Z'))).toBe(false);
  });
});

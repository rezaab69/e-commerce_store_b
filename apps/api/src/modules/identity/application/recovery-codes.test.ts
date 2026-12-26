import { describe, expect, it } from 'vitest';

import { newRecoveryCodes, normalizeRecoveryCode } from './recovery-codes.ts';

describe('recovery codes (IDN-009)', () => {
  it('makes ten different recovery codes that can be read aloud', () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) expect(code).toMatch(/^[A-HJKMNP-TV-Z2-9]{5}-[A-HJKMNP-TV-Z2-9]{5}$/);
  });

  it('takes a recovery code however it is typed', () => {
    expect(normalizeRecoveryCode(' 7kq4m x2prt ')).toBe('7KQ4MX2PRT');
    expect(normalizeRecoveryCode('7KQ4M-X2PRT')).toBe('7KQ4MX2PRT');
  });
});

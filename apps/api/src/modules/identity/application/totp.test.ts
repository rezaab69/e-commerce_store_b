import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { matchTotp, newTotpSecret, totpCode, totpStep, totpUri } from './totp.ts';

/** The secret of RFC 6238's test vectors, "12345678901234567890". */
const RFC_SECRET = newTotpSecret(Buffer.from('12345678901234567890'));

describe('codes of authenticator apps (RFC 6238)', () => {
  it('writes the secret in base32', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(newTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  // The RFC's vectors have eight digits; six are the last six of them.
  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
    [20_000_000_000, '353130'],
  ])('answers the vector of second %i', (seconds, code) => {
    expect(totpCode(RFC_SECRET, totpStep(new Date(seconds * 1_000)))).toBe(code);
  });

  it('accepts a code one step early or late, and no other', () => {
    fc.assert(
      fc.property(fc.integer({ min: 10, max: 10_000_000 }), (step) => {
        const now = new Date(step * 30_000 + 12_000);
        const match = (of: number) =>
          matchTotp(RFC_SECRET, totpCode(RFC_SECRET, of), { lastStep: null, now });
        expect([match(step - 1), match(step), match(step + 1)]).toEqual([step - 1, step, step + 1]);
        // Codes of six digits repeat by chance, but not as a code of a step that is far away.
        expect([null, step - 1, step, step + 1]).toContain(match(step + 2));
        expect(match(step + 2) === step + 2).toBe(false);
      }),
    );
  });

  it('accepts each step once, and none before it', () => {
    const now = new Date(1_234_567_890_000);
    const step = totpStep(now);
    const code = totpCode(RFC_SECRET, step);
    expect(matchTotp(RFC_SECRET, code, { lastStep: step - 1, now })).toBe(step);
    expect(matchTotp(RFC_SECRET, code, { lastStep: step, now })).toBeNull();
  });

  it('reads a code with a space in it, and refuses what is none', () => {
    const now = new Date(1_234_567_890_000);
    expect(matchTotp(RFC_SECRET, '005 924', { lastStep: null, now })).toBe(totpStep(now));
    for (const code of ['', '5924', '0059244', 'abcdef']) {
      expect(matchTotp(RFC_SECRET, code, { lastStep: null, now })).toBeNull();
    }
  });

  it('tells the app who the code is for', () => {
    expect(totpUri('ABC', 'ada+1@example.com', 'Store Builder')).toBe(
      'otpauth://totp/Store%20Builder:ada%2B1%40example.com?secret=ABC&issuer=Store%20Builder' +
        '&algorithm=SHA1&digits=6&period=30',
    );
  });
});

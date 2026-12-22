import { CART_TOKEN_PATTERN } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { cartTokens } from './cart-tokens.ts';

describe('a cart’s token (commerce flows §3)', () => {
  it('is new every time, in the form the contract names', () => {
    const [one, two] = [cartTokens.create(), cartTokens.create()];
    expect(one).toMatch(CART_TOKEN_PATTERN);
    expect(two).not.toBe(one);
  });

  it('is kept as its SHA-256 hash and matched by it only', () => {
    // SHA-256 of "abc" (FIPS 180-2, appendix B.1).
    const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    expect(cartTokens.hash('abc')).toBe(hash);
    expect(cartTokens.matches('abc', hash)).toBe(true);
    expect(cartTokens.matches('abd', hash)).toBe(false);
    expect(cartTokens.matches('abc', hash.slice(2))).toBe(false);
  });
});

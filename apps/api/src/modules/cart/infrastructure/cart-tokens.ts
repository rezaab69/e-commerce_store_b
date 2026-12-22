// A cart's token (commerce flows §3): 32 random bytes in base64url, of which the cart keeps only the
// SHA-256 hash. A token is compared by its hash, in constant time.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import type { CartTokens } from '../application/ports.ts';

function sha256(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export const cartTokens: CartTokens = Object.freeze({
  create: () => randomBytes(32).toString('base64url'),
  hash: (token: string) => sha256(token).toString('hex'),
  matches: (token: string, hash: string) => {
    const expected = Buffer.from(hash, 'hex');
    const actual = sha256(token);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  },
});

// A cart's token (commerce flows §3): 32 random bytes in base64url, of which the cart keeps only the
// SHA-256 hash. A token is compared by its hash, in constant time. The token of a recovery email's link
// is made from the cart's identifier under a key of its own, so that an email sent again has the same.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

import { parseKeyRing } from '@sb/contracts/signed-token';
import type { Uuid } from '@sb/core';

import type { CartTokens } from '../application/ports.ts';

function sha256(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

const RECOVERY_PURPOSE = 'sb:cart-recovery:v1';

/** Makes the tokens of recovery links under the first key of `keyRing` (`PREVIEW_TOKEN_KEYS`). */
export function recoveryTokens(keyRing: string): (cartId: Uuid) => string {
  const [{ secret }] = parseKeyRing(keyRing);
  const key = createHmac('sha256', secret).update(RECOVERY_PURPOSE).digest();
  return (cartId) => createHmac('sha256', key).update(cartId).digest('base64url');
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

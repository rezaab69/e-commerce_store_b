// The token of the link that ends the platform's onboarding emails (P7.9.2): the account's
// identifier and an HMAC of it, under a key derived from the preview tokens' ring for this purpose
// alone. Nothing is stored, and a link works for as long as its key stays in the ring.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { parseKeyRing } from '@sb/contracts/signed-token';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';

const PURPOSE = 'sb:onboarding-emails:v1';

function proofOf(secret: Buffer, account: string): Buffer {
  const key = createHmac('sha256', secret).update(PURPOSE).digest();
  return createHmac('sha256', key).update(account).digest();
}

export function createTipsToken(keyRing: string, userId: Uuid): string {
  const account = encodeTypeId(ID_PREFIXES.user, userId);
  return `${account}.${proofOf(parseKeyRing(keyRing)[0].secret, account).toString('base64url')}`;
}

/** The account that the token is for; `null` when the platform did not make it. */
export function readTipsToken(keyRing: string, token: string): Uuid | null {
  const [account = '', proof = ''] = token.split('.');
  const given = Buffer.from(proof, 'base64url');
  const genuine = parseKeyRing(keyRing).some(({ secret }) => {
    const expected = proofOf(secret, account);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!genuine) return null;
  const id = decodeTypeId(ID_PREFIXES.user, account);
  return id.ok ? id.value : null;
}

import { createHmac } from 'node:crypto';

import { parseKeyRing } from '@sb/contracts/signed-token';
import type { Uuid } from '@sb/core';

const PURPOSE = 'sb:storefront-access:v1';

/**
 * What a visitor of a password-protected store holds (TEN-007): an HMAC over the store and its
 * password's hash, with a key derived from the preview tokens' ring for this purpose alone. After
 * a rotation of the ring's first key, visitors are asked again.
 */
export function storefrontAccessKey(
  keyRing: string,
): (storeId: Uuid, passwordHash: string) => string {
  const [{ secret }] = parseKeyRing(keyRing);
  const key = createHmac('sha256', secret).update(PURPOSE).digest();
  return (storeId, passwordHash) =>
    createHmac('sha256', key).update(`${storeId}|${passwordHash}`).digest('base64url');
}

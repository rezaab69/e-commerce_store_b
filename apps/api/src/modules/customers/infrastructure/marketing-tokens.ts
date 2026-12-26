// The token of the link in a marketing email (P6.1.4): the customer's identifier and an HMAC of it
// and the store, under a key derived from the preview tokens' ring for this purpose alone. Nothing
// is stored, and a link works for as long as its key stays in the ring.
import { createHmac, timingSafeEqual } from 'node:crypto';

import { type KeyRing, parseKeyRing } from '@sb/contracts/signed-token';
import { parseUuid, type Uuid } from '@sb/core';

import type { MarketingTokens } from '../application/ports.ts';

const PURPOSE = 'sb:email-preferences:v1';

function signature(secret: Buffer, storeId: Uuid, customerId: Uuid): Buffer {
  const key = createHmac('sha256', secret).update(PURPOSE).digest();
  return createHmac('sha256', key).update(`${storeId}/${customerId}`).digest();
}

/** The 16 bytes of base64url `text` as a UUID; `null` when it is none. */
function uuidOf(text: string): Uuid | null {
  const hex = Buffer.from(text, 'base64url').toString('hex');
  const parsed = parseUuid(
    [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join(
      '-',
    ),
  );
  return parsed.ok ? parsed.value : null;
}

export class KeyedMarketingTokens implements MarketingTokens {
  readonly #keys: KeyRing;

  constructor(keyRing: string) {
    this.#keys = parseKeyRing(keyRing);
  }

  create(storeId: Uuid, customerId: Uuid): string {
    const id = Buffer.from(customerId.replaceAll('-', ''), 'hex').toString('base64url');
    const proof = signature(this.#keys[0].secret, storeId, customerId).toString('base64url');
    return `${id}.${proof}`;
  }

  read(storeId: Uuid, token: string): Uuid | null {
    const [id = '', proof = ''] = token.split('.');
    const customerId = uuidOf(id);
    if (customerId === null) return null;
    const given = Buffer.from(proof, 'base64url');
    const genuine = this.#keys.some(({ secret }) => {
      const expected = signature(secret, storeId, customerId);
      return given.length === expected.length && timingSafeEqual(given, expected);
    });
    return genuine ? customerId : null;
  }
}

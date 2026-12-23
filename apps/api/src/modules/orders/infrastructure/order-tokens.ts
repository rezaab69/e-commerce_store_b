// The token of an order's status page (P4.7.6; security §5.2): an HMAC of the order's identifier
// under a key the database never holds, so that an email sent weeks later can carry the same link
// although the order keeps only the token's SHA-256 hash. The key is derived from the preview
// tokens' ring for this purpose alone.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

import { type KeyRing, parseKeyRing } from '@sb/contracts/signed-token';
import { invariant, type Uuid } from '@sb/core';

import type { OrderTokens } from '../application/ports.ts';

const PURPOSE = 'sb:order-status-page:v1';

function tokenOf(secret: Buffer, orderId: Uuid): string {
  const key = createHmac('sha256', secret).update(PURPOSE).digest();
  return createHmac('sha256', key).update(orderId).digest('base64url');
}

export class KeyedOrderTokens implements OrderTokens {
  readonly #keys: KeyRing;

  constructor(keyRing: string) {
    this.#keys = parseKeyRing(keyRing);
  }

  create(orderId: Uuid): string {
    return tokenOf(this.#keys[0].secret, orderId);
  }

  /** With any key of the ring: the order may be from before a rotation. */
  recover(orderId: Uuid, hash: string): string {
    const wanted = Buffer.from(hash, 'hex');
    const token = this.#keys
      .map(({ secret }) => tokenOf(secret, orderId))
      .find((candidate) => timingSafeEqual(Buffer.from(this.hash(candidate), 'hex'), wanted));
    invariant(token !== undefined, 'The key of an order token stays in the ring');
    return token;
  }

  hash(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
  }
}

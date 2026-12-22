// The secrets of a shopper's sign-in (security §5.2). Six digits have a million values, which a plain
// hash of them would not hide from whoever reads the table: a code is kept as an HMAC, with a key
// the database never holds, over the code and the request it belongs to. The key is derived from
// the preview tokens' ring for this purpose alone. Session tokens are 256 random bits.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import { type KeyRing, parseKeyRing } from '@sb/contracts/signed-token';
import type { Uuid } from '@sb/core';

import { RandomSecretTokens } from '../../../runtime/security/secret-tokens.ts';
import type { SignInSecrets } from '../application/ports.ts';

const PURPOSE = 'sb:customer-sign-in-code:v1';

function macOf(secret: Buffer, codeId: Uuid, code: string): Buffer {
  const key = createHmac('sha256', secret).update(PURPOSE).digest();
  return createHmac('sha256', key).update(`${codeId}:${code}`).digest();
}

export class KeyedSignInSecrets implements SignInSecrets {
  readonly #keys: KeyRing;
  readonly #tokens = new RandomSecretTokens();

  constructor(keyRing: string) {
    this.#keys = parseKeyRing(keyRing);
  }

  createCode(): string {
    return String(randomInt(1_000_000)).padStart(6, '0');
  }

  hashCode(codeId: Uuid, code: string): string {
    return macOf(this.#keys[0].secret, codeId, code).toString('hex');
  }

  /** With any key of the ring, so that a code sent before a rotation still works. */
  matchesCode(codeId: Uuid, code: string, hash: string): boolean {
    const expected = Buffer.from(hash, 'hex');
    return this.#keys.some(({ secret }) => {
      const actual = macOf(secret, codeId, code);
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    });
  }

  createToken(): { token: string; hash: string } {
    return this.#tokens.create();
  }

  hashToken(token: string): string {
    return this.#tokens.hash(token);
  }
}

// Session and emailed-link tokens (security §5.1): 256 random bits, base64url in the cookie or
// link; the database keeps their SHA-256, so a stolen copy of it cannot be replayed. A fast hash
// is enough: the token is random, not chosen by a person.
import { createHash, randomBytes } from 'node:crypto';

import type { SecretTokens } from '../application/ports.ts';

export class RandomSecretTokens implements SecretTokens {
  create(): { token: string; hash: string } {
    const token = randomBytes(32).toString('base64url');
    return { token, hash: this.hash(token) };
  }

  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}

// Argon2id from Node.js itself (`crypto.argon2`, Node.js 24.7 and later): no native add-on to
// build or audit. Hashing runs on the libuv thread pool, off the event loop.
import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

import type { PasswordHasher } from '../application/ports.ts';
import {
  type Argon2Params,
  CURRENT_ARGON2_PARAMS,
  formatPasswordHash,
  HASH_BYTES,
  needsRehash,
  parsePasswordHash,
  SALT_BYTES,
} from '../domain/credentials.ts';

function derive(
  password: string,
  salt: Uint8Array,
  params: Argon2Params,
  length: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce: salt,
        memory: params.memoryKiB,
        passes: params.passes,
        parallelism: params.parallelism,
        tagLength: length,
      },
      (error, key) => {
        if (error === null) resolve(key);
        else reject(error);
      },
    );
  });
}

export class Argon2PasswordHasher implements PasswordHasher {
  readonly #params: Argon2Params;
  /** The hash an unknown account is checked against, so that it costs the same time. */
  #decoy: string | undefined;

  constructor(params: Argon2Params = CURRENT_ARGON2_PARAMS) {
    this.#params = params;
  }

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const hash = await derive(password, salt, this.#params, HASH_BYTES);
    return formatPasswordHash({ params: this.#params, salt, hash });
  }

  async verify(stored: string | null, password: string): Promise<boolean> {
    const parsed = stored === null ? undefined : parsePasswordHash(stored);
    if (parsed?.ok !== true) {
      const decoy = parsePasswordHash(await this.#decoyHash());
      if (decoy.ok) await derive(password, decoy.value.salt, this.#params, HASH_BYTES);
      return false;
    }
    const { salt, params, hash } = parsed.value;
    const derived = await derive(password, salt, params, hash.length);
    return timingSafeEqual(derived, hash);
  }

  needsRehash(stored: string): boolean {
    const parsed = parsePasswordHash(stored);
    return !parsed.ok || needsRehash(parsed.value, this.#params);
  }

  async #decoyHash(): Promise<string> {
    this.#decoy ??= await this.hash(randomBytes(SALT_BYTES).toString('hex'));
    return this.#decoy;
  }
}

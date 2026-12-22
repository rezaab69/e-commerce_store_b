// Envelope encryption of credentials the platform keeps for others (security §8; system
// architecture §11). Each secret is encrypted with a data key of its own; the key-management
// service wraps that data key, and only the ciphertext, the wrapped key and the name of the wrapping
// key are stored. `KeyManagement` is the port of the service: a cloud key service in time, and
// `LocalKeyManagement`, whose wrapping keys come from the configuration, until then (P0-WP8).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import type { KeyRing } from '@sb/contracts/signed-token';
import { invariant } from '@sb/core';

/** A fresh data key, in the clear for one use, and as it may be stored. */
export interface DataKey {
  readonly keyId: string;
  readonly plaintext: Buffer;
  readonly wrapped: Buffer;
}

export interface KeyManagement {
  /** `context` names what the key is for; unwrapping it needs the same. */
  createDataKey(context: string): Promise<DataKey>;
  /** Rejects when the wrapping key is unknown, or the key was wrapped for another context. */
  unwrapDataKey(keyId: string, wrapped: Buffer, context: string): Promise<Buffer>;
}

/** What is stored of a secret. */
export interface SealedSecret {
  readonly ciphertext: Buffer;
  readonly keyId: string;
}

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
/** The layout of `ciphertext`: version, length of the wrapped key, wrapped key, encrypted secret. */
const VERSION = 1;
const HEADER_BYTES = 3;

function encrypt(key: Buffer, plaintext: Buffer, context: string): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]);
}

/** @throws when the key, the context or a single bit differs. */
function decrypt(key: Buffer, sealed: Buffer, context: string): Buffer {
  invariant(sealed.length >= NONCE_BYTES + TAG_BYTES, 'The ciphertext is too short');
  const decipher = createDecipheriv(ALGORITHM, key, sealed.subarray(0, NONCE_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(sealed.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(sealed.subarray(NONCE_BYTES + TAG_BYTES)),
    decipher.final(),
  ]);
}

/**
 * Wrapping keys from the configuration (`CREDENTIAL_KEYS`), newest first: the first wraps, every
 * one unwraps, so a key is rotated by adding the new one in front.
 */
export class LocalKeyManagement implements KeyManagement {
  readonly #keys: ReadonlyMap<string, Buffer>;
  readonly #current: string;

  constructor(ring: KeyRing) {
    this.#keys = new Map(
      ring.map(({ id, secret }) => [
        id,
        Buffer.from(hkdfSync('sha256', secret, '', 'sb-credential-key', KEY_BYTES)),
      ]),
    );
    this.#current = ring[0].id;
  }

  async createDataKey(context: string): Promise<DataKey> {
    const plaintext = randomBytes(KEY_BYTES);
    const wrapped = encrypt(this.#key(this.#current), plaintext, context);
    return Promise.resolve({ keyId: this.#current, plaintext, wrapped });
  }

  async unwrapDataKey(keyId: string, wrapped: Buffer, context: string): Promise<Buffer> {
    return Promise.resolve(decrypt(this.#key(keyId), wrapped, context));
  }

  #key(id: string): Buffer {
    const key = this.#keys.get(id);
    invariant(key !== undefined, `The credential key ${id} is not configured`);
    return key;
  }
}

/** Seals and opens secrets with a data key each. */
export class SecretBox {
  readonly #keys: KeyManagement;

  constructor(keys: KeyManagement) {
    this.#keys = keys;
  }

  /**
   * `context` names the row the secret belongs to, such as its store and identifier: a ciphertext
   * copied into another row does not open there.
   */
  async seal(plaintext: string, context: string): Promise<SealedSecret> {
    const dataKey = await this.#keys.createDataKey(context);
    try {
      const header = Buffer.alloc(HEADER_BYTES);
      header.writeUInt8(VERSION, 0);
      header.writeUInt16BE(dataKey.wrapped.length, 1);
      const sealed = encrypt(dataKey.plaintext, Buffer.from(plaintext, 'utf8'), context);
      return {
        ciphertext: Buffer.concat([header, dataKey.wrapped, sealed]),
        keyId: dataKey.keyId,
      };
    } finally {
      dataKey.plaintext.fill(0);
    }
  }

  /** @throws when the secret was sealed for another context, or was altered. */
  async open({ ciphertext, keyId }: SealedSecret, context: string): Promise<string> {
    invariant(
      ciphertext.length > HEADER_BYTES && ciphertext.readUInt8(0) === VERSION,
      'The sealed secret has an unknown layout',
    );
    const end = HEADER_BYTES + ciphertext.readUInt16BE(1);
    const dataKey = await this.#keys.unwrapDataKey(
      keyId,
      ciphertext.subarray(HEADER_BYTES, end),
      context,
    );
    try {
      return decrypt(dataKey, ciphertext.subarray(end), context).toString('utf8');
    } finally {
      dataKey.fill(0);
    }
  }
}

// Passwords (security §5.1): the policy for a new password, and the stored Argon2id hash in PHC
// string format, which carries its own parameters so that they can be raised later and each hash
// upgraded at the next sign-in.
import { err, type FieldIssue, ok, type Result } from '@sb/core';

/** At least 10 characters and no composition rules; the maximum bounds the hashing cost. */
export const PASSWORD_LENGTH = Object.freeze({ min: 10, max: 256 });

export interface Argon2Params {
  /** Memory in KiB. */
  readonly memoryKiB: number;
  /** Iterations over the memory. */
  readonly passes: number;
  /** Lanes. */
  readonly parallelism: number;
}

/**
 * Above the OWASP minimum for Argon2id (19 MiB, two passes, one lane): a third pass brings it to
 * about 100 ms on current server hardware, as security §5.1 asks.
 */
export const CURRENT_ARGON2_PARAMS: Argon2Params = Object.freeze({
  memoryKiB: 19_456,
  passes: 3,
  parallelism: 1,
});

export const SALT_BYTES = 16;
export const HASH_BYTES = 32;

export interface PasswordHash {
  readonly params: Argon2Params;
  readonly salt: Uint8Array;
  readonly hash: Uint8Array;
}

/** `$argon2id$v=19$m=…,t=…,p=…$<salt>$<hash>`, both in base64 without padding. */
export function formatPasswordHash({ params, salt, hash }: PasswordHash): string {
  const settings = `m=${String(params.memoryKiB)},t=${String(params.passes)},p=${String(params.parallelism)}`;
  return `$argon2id$v=19$${settings}$${toBase64(salt)}$${toBase64(hash)}`;
}

const PHC =
  /^\$argon2id\$v=19\$m=(\d{1,7}),t=(\d{1,3}),p=(\d{1,3})\$([A-Za-z0-9+/]+)\$([A-Za-z0-9+/]+)$/;

export function parsePasswordHash(text: string): Result<PasswordHash, 'unsupported_hash'> {
  const match = PHC.exec(text);
  if (match === null) return err('unsupported_hash');
  const [, memory = '', passes = '', parallelism = '', salt = '', hash = ''] = match;
  const params = {
    memoryKiB: Number(memory),
    passes: Number(passes),
    parallelism: Number(parallelism),
  };
  if (params.memoryKiB < 8 || params.passes < 1 || params.parallelism < 1) {
    return err('unsupported_hash');
  }
  return ok({ params, salt: fromBase64(salt), hash: fromBase64(hash) });
}

/** Whether the hash was made with weaker parameters than the current ones. */
export function needsRehash(stored: PasswordHash, current = CURRENT_ARGON2_PARAMS): boolean {
  return (
    stored.params.memoryKiB < current.memoryKiB ||
    stored.params.passes < current.passes ||
    stored.params.parallelism < current.parallelism ||
    stored.hash.length !== HASH_BYTES
  );
}

/** What is wrong with a new password; empty when it is acceptable. */
export function newPasswordIssues(
  password: string,
  { breached }: { readonly breached: boolean },
): readonly FieldIssue[] {
  if (password.length < PASSWORD_LENGTH.min) {
    return [
      {
        path: 'password',
        code: 'too_small',
        message: `Use at least ${String(PASSWORD_LENGTH.min)} characters.`,
      },
    ];
  }
  if (password.length > PASSWORD_LENGTH.max) {
    return [
      {
        path: 'password',
        code: 'too_big',
        message: `Use at most ${String(PASSWORD_LENGTH.max)} characters.`,
      },
    ];
  }
  if (breached) {
    return [
      {
        path: 'password',
        code: 'breached_password',
        message: 'This password appears in known data breaches. Choose another one.',
      },
    ];
  }
  return [];
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/=+$/, '');
}

function fromBase64(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, 'base64'));
}

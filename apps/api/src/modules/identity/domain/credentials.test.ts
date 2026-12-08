import { describe, expect, it } from 'vitest';

import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '@sb/contracts';

import {
  CURRENT_ARGON2_PARAMS,
  formatPasswordHash,
  needsRehash,
  newPasswordIssues,
  PASSWORD_LENGTH,
  parsePasswordHash,
} from './credentials.ts';

const salt = Uint8Array.from({ length: 16 }, (_, index) => index);
const hash = Uint8Array.from({ length: 32 }, (_, index) => 255 - index);

describe('password hashes in PHC format', () => {
  it('writes the algorithm, version, parameters, salt and hash, and reads them back', () => {
    const text = formatPasswordHash({ params: CURRENT_ARGON2_PARAMS, salt, hash });

    expect(text).toBe(
      '$argon2id$v=19$m=19456,t=3,p=1$AAECAwQFBgcICQoLDA0ODw$//79/Pv6+fj39vX08/Lx8O/u7ezr6uno5+bl5OPi4eA',
    );
    const parsed = parsePasswordHash(text);
    expect(parsed.ok && parsed.value.params).toEqual(CURRENT_ARGON2_PARAMS);
    expect(parsed.ok && [...parsed.value.salt]).toEqual([...salt]);
    expect(parsed.ok && [...parsed.value.hash]).toEqual([...hash]);
  });

  it('refuses other algorithms, versions and malformed strings', () => {
    for (const text of [
      '',
      'plain',
      '$argon2i$v=19$m=19456,t=3,p=1$AAECAwQFBgcICQoLDA0ODw$AAAA',
      '$argon2id$v=16$m=19456,t=3,p=1$AAECAwQFBgcICQoLDA0ODw$AAAA',
      '$argon2id$v=19$m=19456,t=3$AAECAwQFBgcICQoLDA0ODw$AAAA',
      '$argon2id$v=19$m=0,t=3,p=1$AAECAwQFBgcICQoLDA0ODw$AAAA',
      '$argon2id$v=19$m=19456,t=3,p=1$$AAAA',
      '$argon2id$v=19$m=19456,t=3,p=1$AAECAwQFBgcICQoLDA0ODw$',
      '$argon2id$v=19$m=19456,t=3,p=1$not*base64$AAAA',
    ]) {
      expect(parsePasswordHash(text)).toEqual({ ok: false, error: 'unsupported_hash' });
    }
  });

  it('asks for a new hash when any parameter is below the current one, never above', () => {
    const at = (params: Partial<typeof CURRENT_ARGON2_PARAMS>): boolean =>
      needsRehash({ params: { ...CURRENT_ARGON2_PARAMS, ...params }, salt, hash });

    expect(at({})).toBe(false);
    expect(at({ memoryKiB: 4096 })).toBe(true);
    expect(at({ passes: 2 })).toBe(true);
    expect(at({ memoryKiB: 65_536, passes: 4 })).toBe(false);
    expect(needsRehash({ params: CURRENT_ARGON2_PARAMS, salt, hash: hash.slice(0, 16) })).toBe(
      true,
    );
  });

  it('uses at least the OWASP minimum for Argon2id: 19 MiB, two passes, one lane', () => {
    expect(CURRENT_ARGON2_PARAMS.memoryKiB).toBeGreaterThanOrEqual(19_456);
    expect(CURRENT_ARGON2_PARAMS.passes).toBeGreaterThanOrEqual(2);
    expect(CURRENT_ARGON2_PARAMS.parallelism).toBe(1);
  });
});

describe('the password policy', () => {
  it('is the one the contract publishes', () => {
    expect(PASSWORD_LENGTH).toEqual({ min: PASSWORD_MIN_LENGTH, max: PASSWORD_MAX_LENGTH });
  });

  it('accepts any characters once the length is right, with no composition rules', () => {
    expect(newPasswordIssues('aaaaaaaaaa', { breached: false })).toEqual([]);
    expect(newPasswordIssues('пароль пароль', { breached: false })).toEqual([]);
  });

  it('refuses a password that is too short or too long', () => {
    expect(newPasswordIssues('a'.repeat(9), { breached: false })).toMatchObject([
      { path: 'password', code: 'too_small' },
    ]);
    expect(newPasswordIssues('a'.repeat(257), { breached: false })).toMatchObject([
      { path: 'password', code: 'too_big' },
    ]);
  });

  it('refuses a breached password, whatever its length', () => {
    expect(newPasswordIssues('correct horse battery staple', { breached: true })).toEqual([
      {
        path: 'password',
        code: 'breached_password',
        message: 'This password appears in known data breaches. Choose another one.',
      },
    ]);
  });
});

import { describe, expect, it } from 'vitest';

import type { BotChallenge } from '../application/ports.ts';
import { CURRENT_ARGON2_PARAMS, parsePasswordHash } from '../domain/credentials.ts';
import { Argon2PasswordHasher } from './argon2-password-hasher.ts';
import { NoopBotChallenge, OfflineBreachedPasswordChecker } from './local-guards.ts';
import { RandomSecretTokens } from '../../../runtime/security/secret-tokens.ts';

// Cheap parameters keep the tests fast; one test checks the production parameters.
const FAST = { memoryKiB: 64, passes: 1, parallelism: 1 };

describe('Argon2PasswordHasher', () => {
  it('hashes with a random salt and verifies only the same password', async () => {
    const hasher = new Argon2PasswordHasher(FAST);

    const first = await hasher.hash('correct horse battery');
    const second = await hasher.hash('correct horse battery');

    expect(first).toMatch(/^\$argon2id\$v=19\$m=64,t=1,p=1\$/);
    expect(first).not.toBe(second);
    await expect(hasher.verify(first, 'correct horse battery')).resolves.toBe(true);
    await expect(hasher.verify(first, 'correct horse batterY')).resolves.toBe(false);
  });

  it('answers false for a missing or unreadable hash, after the same work', async () => {
    const hasher = new Argon2PasswordHasher(FAST);

    await expect(hasher.verify(null, 'anything at all')).resolves.toBe(false);
    await expect(hasher.verify('not a hash', 'anything at all')).resolves.toBe(false);
  });

  it('asks for a rehash when the parameters were weaker or the hash is unreadable', async () => {
    const weak = await new Argon2PasswordHasher(FAST).hash('correct horse battery');
    const hasher = new Argon2PasswordHasher(CURRENT_ARGON2_PARAMS);

    expect(hasher.needsRehash(weak)).toBe(true);
    expect(hasher.needsRehash('not a hash')).toBe(true);
  });

  it('uses the production parameters by default, and their hashes need no rehash', async () => {
    const hasher = new Argon2PasswordHasher();

    const stored = await hasher.hash('correct horse battery');

    const parsed = parsePasswordHash(stored);
    expect(parsed.ok && parsed.value.params).toEqual(CURRENT_ARGON2_PARAMS);
    expect(hasher.needsRehash(stored)).toBe(false);
    await expect(hasher.verify(stored, 'correct horse battery')).resolves.toBe(true);
  });
});

describe('RandomSecretTokens', () => {
  it('creates 256-bit URL-safe tokens and stores only their SHA-256', () => {
    const tokens = new RandomSecretTokens();

    const { token, hash } = tokens.create();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens.hash(token)).toBe(hash);
    expect(tokens.create().token).not.toBe(token);
  });
});

describe('OfflineBreachedPasswordChecker', () => {
  it('knows common passwords long enough to pass the length rule, in any case', async () => {
    const checker = new OfflineBreachedPasswordChecker();

    await expect(checker.isBreached('1234567890')).resolves.toBe(true);
    await expect(checker.isBreached('Password1234')).resolves.toBe(true);
    await expect(checker.isBreached('correct horse battery staple')).resolves.toBe(false);
  });
});

describe('NoopBotChallenge', () => {
  it('accepts every response: there is no challenge widget yet', async () => {
    const bot: BotChallenge = new NoopBotChallenge();

    await expect(bot.verify(undefined, '192.0.2.1')).resolves.toBe(true);
  });
});

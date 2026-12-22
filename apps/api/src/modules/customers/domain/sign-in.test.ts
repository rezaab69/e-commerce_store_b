import { describe, expect, it } from 'vitest';

import { CODE_ATTEMPTS, type CodeState, isCodeOpen, isSessionOpen } from './sign-in.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

const CODE: CodeState = { codeHash: 'hash', attempts: 0, expiresAt: at(10), consumedAt: null };

describe('a sign-in code (security §5.2)', () => {
  it.each<[string, Partial<CodeState>, boolean]>([
    ['new', {}, true],
    ['with one attempt left', { attempts: CODE_ATTEMPTS - 1 }, true],
    ['out of attempts', { attempts: CODE_ATTEMPTS }, false],
    ['expired this moment', { expiresAt: NOW }, false],
    ['used', { consumedAt: at(-1) }, false],
    ['not sent yet', { codeHash: null }, false],
  ])('%s', (_, change, open) => {
    expect(isCodeOpen({ ...CODE, ...change }, NOW)).toBe(open);
  });
});

describe('a session', () => {
  it('ends when it expires or is revoked', () => {
    expect(isSessionOpen({ expiresAt: at(1), revokedAt: null }, NOW)).toBe(true);
    expect(isSessionOpen({ expiresAt: NOW, revokedAt: null }, NOW)).toBe(false);
    expect(isSessionOpen({ expiresAt: at(1), revokedAt: NOW }, NOW)).toBe(false);
  });
});

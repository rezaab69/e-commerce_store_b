import { describe, expect, it } from 'vitest';

import { clearedSessionCookie, readSessionToken, sessionCookie } from './session-cookie.ts';

const token = 'AbC-_123'.repeat(6).slice(0, 43);

describe('the session cookie (security §5.1)', () => {
  it('is __Host- prefixed, HttpOnly, Secure, SameSite=Lax, for the whole host, until expiry', () => {
    const now = new Date('2026-11-22T10:00:00.000Z');
    const expiresAt = new Date('2026-12-22T10:00:00.000Z');

    expect(sessionCookie(token, expiresAt, now)).toBe(
      `__Host-sb_session=${token}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
    );
  });

  it('lasts as long as the session, though set a moment after the session began', () => {
    const now = new Date('2026-11-22T10:00:00.007Z');
    const expiresAt = new Date('2026-12-22T10:00:00.000Z');

    expect(sessionCookie(token, expiresAt, now)).toContain('Max-Age=2592000;');
  });

  it('is cleared with the same attributes', () => {
    expect(clearedSessionCookie()).toBe(
      '__Host-sb_session=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax',
    );
  });

  it('is read from the Cookie header among other cookies', () => {
    expect(readSessionToken(`theme=dark; __Host-sb_session=${token}; lang=en`)).toBe(token);
    expect(readSessionToken(`__Host-sb_session=${token}`)).toBe(token);
  });

  it('is ignored when absent, empty or not a token', () => {
    expect(readSessionToken(undefined)).toBeUndefined();
    expect(readSessionToken('theme=dark')).toBeUndefined();
    expect(readSessionToken('__Host-sb_session=')).toBeUndefined();
    expect(readSessionToken('__Host-sb_session=<script>')).toBeUndefined();
    expect(readSessionToken(`sb_session=${token}`)).toBeUndefined();
  });
});

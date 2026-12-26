// The session cookie (security §5.1; threat T3). `__Host-` makes browsers accept it only when it
// is Secure, has Path=/ and no Domain, so it belongs to the API's own host and nothing else can
// set or read it. Browsers treat http://localhost as secure, so the same cookie works locally.
import { SESSION_COOKIE } from '@sb/contracts';

import type { ExternalSignInRequest } from '../application/ports.ts';

const ATTRIBUTES = 'HttpOnly; Secure; SameSite=Lax';

/** Tokens are base64url; anything else in the cookie is not one of ours. */
const TOKEN = /^[A-Za-z0-9_-]{1,200}$/;

export function sessionCookie(token: string, expiresAt: Date, now: Date): string {
  return cookieOf(SESSION_COOKIE, token, expiresAt, now);
}

/** A cookie of this module's kind, which the platform console's session is too. */
export function cookieOf(name: string, token: string, expiresAt: Date, now: Date): string {
  // Rounded up: the cookie ends with the session, not a second before it.
  const maxAge = Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1_000));
  return `${name}=${token}; Path=/; Max-Age=${String(maxAge)}; ${ATTRIBUTES}`;
}

export function clearedSessionCookie(): string {
  return clearedCookie(SESSION_COOKIE);
}

export function clearedCookie(name: string): string {
  return `${name}=; Path=/; Max-Age=0; ${ATTRIBUTES}`;
}

/** The session token in a `Cookie` header, if there is a well-formed one. */
export function readSessionToken(header: string | undefined): string | undefined {
  return readCookie(header, SESSION_COOKIE);
}

/** Knows a browser again at its next sign-in, long after its session ended. */
const DEVICE_COOKIE = '__Host-sb_device';

export function deviceCookie(token: string, expiresAt: Date, now: Date): string {
  return cookieOf(DEVICE_COOKIE, token, expiresAt, now);
}

export function readDeviceToken(header: string | undefined): string | undefined {
  return readCookie(header, DEVICE_COOKIE);
}

/** Ties a visit to the external identity provider to the browser that began it. */
const EXTERNAL_COOKIE = '__Host-sb_external';
const EXTERNAL_SECONDS = 600;

export function externalCookie({ state, nonce, codeVerifier }: ExternalSignInRequest): string {
  const value = [state, nonce, codeVerifier].join('.');
  return `${EXTERNAL_COOKIE}=${value}; Path=/; Max-Age=${String(EXTERNAL_SECONDS)}; ${ATTRIBUTES}`;
}

export function clearedExternalCookie(): string {
  return clearedCookie(EXTERNAL_COOKIE);
}

export function readExternalRequest(header: string | undefined): ExternalSignInRequest | null {
  const value = readCookie(header, EXTERNAL_COOKIE, /^[\w-]{1,100}(?:\.[\w-]{1,100}){2}$/);
  const [state, nonce, codeVerifier] = value?.split('.') ?? [];
  if (state === undefined || nonce === undefined || codeVerifier === undefined) return null;
  return { state, nonce, codeVerifier };
}

export function readCookie(
  header: string | undefined,
  name: string,
  form: RegExp = TOKEN,
): string | undefined {
  if (header === undefined) return undefined;
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1 || pair.slice(0, separator).trim() !== name) continue;
    const value = pair.slice(separator + 1).trim();
    return form.test(value) ? value : undefined;
  }
  return undefined;
}

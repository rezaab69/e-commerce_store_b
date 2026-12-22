// The cookie of a signed-in shopper on the store's own host (security §5.2; P4.3.3): the token of
// a session the API accepts on this store only.
import { CUSTOMER_TOKEN_PATTERN } from '@sb/contracts';

import { clearedCookie, cookieValue, setCookie } from './cookies.ts';

const sessionCookieOf = (secure: boolean) => ({ name: 'sb_customer', secure });

/** The session's token in a request's `Cookie` header; `null` without one of its shape. */
export function sessionOfCookies(header: string | null, secure: boolean): string | null {
  // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- a fixed pattern of one bounded class, which cannot backtrack
  const token = cookieValue(header, sessionCookieOf(secure));
  return token !== null && CUSTOMER_TOKEN_PATTERN.test(token) ? token : null;
}

/** Keeps the session until it ends. */
export function sessionCookie(
  token: string,
  { expiresAt, now, secure }: { expiresAt: Date; now: Date; secure: boolean },
): string {
  return setCookie(sessionCookieOf(secure), token, { expiresAt, now });
}

/** Forgets the session. */
export function clearedSessionCookie(secure: boolean): string {
  return clearedCookie(sessionCookieOf(secure));
}

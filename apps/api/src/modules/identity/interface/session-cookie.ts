// The session cookie (security §5.1; threat T3). `__Host-` makes browsers accept it only when it
// is Secure, has Path=/ and no Domain, so it belongs to the API's own host and nothing else can
// set or read it. Browsers treat http://localhost as secure, so the same cookie works locally.
import { SESSION_COOKIE } from '@sb/contracts';

const ATTRIBUTES = 'HttpOnly; Secure; SameSite=Lax';

/** Tokens are base64url; anything else in the cookie is not one of ours. */
const TOKEN = /^[A-Za-z0-9_-]{1,200}$/;

export function sessionCookie(token: string, expiresAt: Date, now: Date): string {
  // Rounded up: the cookie ends with the session, not a second before it.
  const maxAge = Math.max(0, Math.ceil((expiresAt.getTime() - now.getTime()) / 1_000));
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${String(maxAge)}; ${ATTRIBUTES}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; ${ATTRIBUTES}`;
}

/** The session token in a `Cookie` header, if there is a well-formed one. */
export function readSessionToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1 || pair.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const value = pair.slice(separator + 1).trim();
    return TOKEN.test(value) ? value : undefined;
  }
  return undefined;
}

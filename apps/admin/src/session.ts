// Where a user goes around signing in (P1.8.1, P1.8.6).
import { z } from 'zod';

/**
 * A path of the admin to return to after signing in, or `undefined`. Only paths on this origin
 * are followed, never another site (an open redirect).
 */
export function safeRedirect(value: string | undefined): string | undefined {
  if (value === undefined || !value.startsWith('/') || value.startsWith('//')) return undefined;
  if (value.includes('\\')) return undefined;
  return value;
}

const SIGN_IN_NOTICES = [
  'verified',
  'passwordReset',
  'accountCreated',
  'signedOut',
  'codeExpired',
] as const;

/** The sign-in page's search: where to go next, and why the user is here. */
export const signInSearch = z.object({
  redirect: z.string().max(2_000).optional().catch(undefined),
  /** The session ended while the admin was in use. */
  expired: z.boolean().optional().catch(undefined),
  /** What just happened elsewhere: the email was verified, the password reset… */
  notice: z.enum(SIGN_IN_NOTICES).optional().catch(undefined),
  email: z.string().max(254).optional().catch(undefined),
});

/** The token of an emailed link, which travels in the fragment: `#token=…` (P1-WP1). */
export function tokenFromHash(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('token');
  return token === null || token === '' ? null : token;
}

const EXTERNAL_RETURN_KEY = 'sb.external-sign-in.return';

/** Keeps where to go after a sign-in at the external provider, which leaves the admin (P7.5.3). */
export function keepExternalReturn(path: string | undefined): void {
  if (path === undefined) sessionStorage.removeItem(EXTERNAL_RETURN_KEY);
  else sessionStorage.setItem(EXTERNAL_RETURN_KEY, path);
}

/** What `keepExternalReturn` kept, once. */
export function takeExternalReturn(): string | undefined {
  const path = sessionStorage.getItem(EXTERNAL_RETURN_KEY) ?? undefined;
  sessionStorage.removeItem(EXTERNAL_RETURN_KEY);
  return path;
}

// A store's handle (P1.2.3): its permanent name in the platform and the label of its free address
// `<handle>.<STORES_DOMAIN>` (DOM-001). A DNS label, so lowercase ASCII; no double hyphen, which
// also rules out punycode (`xn--`); and none of the names the platform serves itself.
import type { FieldIssue } from '@sb/core';

const MIN_LENGTH = 3;
const MAX_LENGTH = 40;
const FORMAT = /^[a-z](?:[a-z0-9]|-(?!-))*[a-z0-9]$/;

/** Hostnames of the platform under STORES_DOMAIN (infrastructure §5) and names that mislead. */
export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  'abuse',
  'account',
  'accounts',
  'admin',
  'api',
  'app',
  'apps',
  'assets',
  'auth',
  'billing',
  'blog',
  'cdn',
  'checkout',
  'console',
  'dashboard',
  'demo',
  'dev',
  'docs',
  'email',
  'ftp',
  'help',
  'hostmaster',
  'images',
  'img',
  'imap',
  'internal',
  'localhost',
  'login',
  'logout',
  'mail',
  'media',
  'mx',
  'ns1',
  'ns2',
  'oauth',
  'platform',
  'pop',
  'postmaster',
  'preview',
  'root',
  'sandbox',
  'security',
  'signin',
  'signup',
  'smtp',
  'staging',
  'static',
  'status',
  'store',
  'storefront',
  'stores',
  'support',
  'system',
  'test',
  'webmaster',
  'www',
]);

export function normalizeHandle(handle: string): string {
  return handle.trim().toLowerCase();
}

/** What is wrong with a handle, as given; empty when it may be used (if nobody has it yet). */
export function handleIssues(handle: string): readonly FieldIssue[] {
  if (handle.length < MIN_LENGTH) {
    return [issue('too_small', `Use at least ${String(MIN_LENGTH)} characters.`)];
  }
  if (handle.length > MAX_LENGTH) {
    return [issue('too_big', `Use at most ${String(MAX_LENGTH)} characters.`)];
  }
  if (!FORMAT.test(handle)) {
    return [
      issue(
        'invalid_format',
        'Use lowercase letters, digits and single hyphens, starting with a letter.',
      ),
    ];
  }
  if (RESERVED_HANDLES.has(handle)) return [issue('reserved', 'This handle is reserved.')];
  return [];
}

function issue(code: string, message: string): FieldIssue {
  return { path: 'handle', code, message };
}

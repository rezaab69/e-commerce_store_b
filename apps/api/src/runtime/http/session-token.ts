// The session token a request's cookie carries, read without validating it: the rate limits count
// by it, and idempotency keys outside every store belong to it. Authentication is the identity
// module's (`StoreAccess`, the controllers); nothing here trusts the token.
import { type ApiSurface, CONSOLE_COOKIE, SESSION_COOKIE } from '@sb/contracts';

/** The console has a session of its own; both cookies can be there when both run on one host. */
export function sessionTokenOf(
  cookie: string | undefined,
  surface: ApiSurface,
): string | undefined {
  const name = surface === 'platform' ? CONSOLE_COOKIE : SESSION_COOKIE;
  for (const pair of (cookie ?? '').split(';')) {
    const separator = pair.indexOf('=');
    if (separator !== -1 && pair.slice(0, separator).trim() === name) {
      const token = pair.slice(separator + 1).trim();
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- an empty cookie value, not a comparison with a secret
      if (token !== '') return token;
    }
  }
  return undefined;
}

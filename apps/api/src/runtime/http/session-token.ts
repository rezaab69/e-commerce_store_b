// The session token a request's cookie carries, read without validating it: the rate limits count
// by it, and idempotency keys outside every store belong to it. Authentication is the identity
// module's (`StoreAccess`, the controllers); nothing here trusts the token.
import { SESSION_COOKIE } from '@sb/contracts';

export function sessionTokenOf(cookie: string | undefined): string | undefined {
  for (const pair of (cookie ?? '').split(';')) {
    const separator = pair.indexOf('=');
    if (separator !== -1 && pair.slice(0, separator).trim() === SESSION_COOKIE) {
      const token = pair.slice(separator + 1).trim();
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- an empty cookie value, not a comparison with a secret
      if (token !== '') return token;
    }
  }
  return undefined;
}

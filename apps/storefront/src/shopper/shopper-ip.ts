// The shopper's own address, for the API's limits on signing in (security §5.2): the API sees only
// this server's. `X-Forwarded-For` is believed as far as the deployment's own proxies wrote it.
import { isIP } from 'node:net';

/**
 * The address the outermost of `trustedHops` proxies saw: each appends the address it was called
 * from, so it is that many from the end; what comes before it, the client may have written. `null`
 * without a proxy to believe: Next.js gives a route no other sight of the connection.
 */
export function shopperIp(headers: Headers, trustedHops: number): string | null {
  if (trustedHops === 0) return null;
  const chain = (headers.get('x-forwarded-for') ?? '').split(',').map((part) => part.trim());
  const address = chain.at(-trustedHops) ?? '';
  return isIP(address) === 0 ? null : address;
}

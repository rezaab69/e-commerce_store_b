// Whether the edge may get a certificate for a hostname (P5.7.1; infrastructure §5): only for one at
// which a store is, its free address or a domain it has proven to own. Without this, anyone could
// point names at the edge and have it ask the certificate authority for each. The proxy does not
// run for it; what it tells, a visit to the hostname tells too.
import { env } from '../../../env.ts';
import { logEvent } from '../../../log.ts';
import { normalizeHost } from '../../../stores/host.ts';
import { hosts } from '../../../stores/hosts.ts';

function answer(status: number): Response {
  return new Response(null, { status, headers: { 'cache-control': 'no-store' } });
}

export async function GET(request: Request): Promise<Response> {
  const hostname = normalizeHost(new URL(request.url).searchParams.get('domain'));
  if (hostname === null || hostname === env.STORES_DOMAIN) return answer(404);
  try {
    return answer((await hosts.resolve(hostname)) === null ? 404 : 200);
  } catch (error) {
    logEvent('error', 'store.lookup_failed', { hostname }, error);
    return answer(503);
  }
}

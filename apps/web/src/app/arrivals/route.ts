// The site's own counter (P7.9.2): passed on to the API, which limits how often one address counts.
import { createSiteApi } from '../../api.ts';
import { webEnv } from '../../env.ts';
import { logEvent } from '../../log.ts';
import { visitorAddress } from '../../visitor.ts';

export async function POST(request: Request): Promise<Response> {
  const env = webEnv();
  const address = visitorAddress(request.headers.get('x-forwarded-for'), env.TRUST_PROXY_HOPS);
  const forwarding: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    if (address !== null) headers.set('x-forwarded-for', address);
    return fetch(input, { ...init, headers });
  };
  // Only pages of this site ask; browsers say so.
  if (request.headers.get('sec-fetch-site') === 'same-origin') {
    try {
      await createSiteApi(env.API_URL, forwarding).recordFunnelStep(
        { body: { step: 'site_visited' } },
        { signal: AbortSignal.timeout(2_000) },
      );
    } catch (error) {
      logEvent('info', 'arrival.not_counted', {}, error);
    }
  }
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}

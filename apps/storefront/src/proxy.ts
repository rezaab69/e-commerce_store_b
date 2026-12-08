// The request-interception layer (storefront §6, step 1): it resolves each request's store from
// its host before any route renders.
import { type NextRequest, NextResponse } from 'next/server';

import { env } from './env.ts';
import { resolveStore } from './stores/host.ts';

/** No route serves this path, so the root not-found page answers it, with status 404. */
const UNKNOWN_STORE_PATH = '/store-not-found';

// A rewrite stays inside the server only when its origin equals the server's own. Next.js 16.4
// gives the proxy a URL with the hostname `localhost` but compares it with the hostname the server
// was started with. Started with a specific address such as 127.0.0.1, every rewrite below becomes
// a failing outbound request (status 500), however its URL is built. So the server is started
// without --hostname, or with 0.0.0.0, which Next.js also treats as `localhost`.

export function proxy(request: NextRequest): NextResponse {
  if (resolveStore(request.headers.get('host'), env.STORES_DOMAIN) === null) {
    // Rewritten, not passed on: a request without a store must never reach store routes.
    const target = request.nextUrl.clone();
    target.pathname = UNKNOWN_STORE_PATH;
    target.search = '';
    return NextResponse.rewrite(target);
  }
  // P3.4.1 rewrites a resolved store's requests to its routes. No host resolves before then.
  return NextResponse.next();
}

export const config = {
  // Everything except Next.js's own assets and endpoints, and the health routes.
  matcher: ['/((?!_next/|__nextjs|favicon\\.ico$|healthz$|healthz/api$).*)'],
};

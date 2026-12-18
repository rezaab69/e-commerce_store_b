// The request-interception layer (storefront §6, steps 1 and 2; P3.4.1, P3.4.5, P3.4.6). It resolves
// each request's store from its host through the host map, then answers the platform's own page,
// redirects to the store's primary domain, or rewrites the request into the store's route tree:
// `/live/<store>/…`, or `/draft/<store>/<preview token>/…` in draft mode. Every request passes
// here, so no request reaches a store's pages but through its own host.
import { ApiError } from '@sb/api-client';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { type NextRequest, NextResponse } from 'next/server';

import { createStoreApi } from './data/store-api.ts';
import { env, PLAYGROUND_ENABLED } from './env.ts';
import { logEvent } from './log.ts';
import { platformPage } from './platform-page.ts';
import { pageCacheHeaders } from './stores/cache-policy.ts';
import { HostMap, normalizeHost, type StoreProfile } from './stores/host.ts';
import { decideRoute, isPlaygroundRequest } from './stores/routing.ts';

const keys = parseKeyRing(env.STOREFRONT_SERVICE_KEYS);
const adminOrigin = new URL(env.ADMIN_URL).origin;

/** How long the proxy waits for the API to say which store a host is. */
const LOOKUP_TIMEOUT_MS = 2_000;

const hosts = new HostMap({
  now: () => performance.now(),
  lookup: async (hostname) => {
    const api = createStoreApi({
      baseUrl: env.API_URL,
      keys,
      claims: { host: hostname },
      clock: systemClock,
    });
    try {
      return await api.getStorefrontStore(undefined, {
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
});

/** The store at the host; `undefined` when the API did not answer. */
async function storeAt(hostname: string): Promise<StoreProfile | null | undefined> {
  // The stores domain itself is no store's address.
  if (hostname === env.STORES_DOMAIN) return null;
  try {
    return await hosts.resolve(hostname);
  } catch (error) {
    logEvent('error', 'store.lookup_failed', { hostname }, error);
    return undefined;
  }
}

// A rewrite stays inside the server only when its origin equals the server's own. Next.js 16.4
// gives the proxy a URL with the hostname `localhost` but compares it with the hostname the server
// was started with. Started with a specific address such as 127.0.0.1, every rewrite below becomes
// a failing outbound request (status 500), however its URL is built. So the server is started
// without --hostname, or with 0.0.0.0, which Next.js also treats as `localhost`.

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const hostname = normalizeHost(request.headers.get('host'));
  const playground = { enabled: PLAYGROUND_ENABLED, storesDomain: env.STORES_DOMAIN };
  if (isPlaygroundRequest(hostname, request.nextUrl.pathname, playground)) {
    const response = NextResponse.next();
    response.headers.set('x-robots-tag', 'noindex, nofollow');
    response.headers.set('cache-control', 'no-store');
    return response;
  }
  const store = hostname === null ? null : await storeAt(hostname);
  const { protocol, port, pathname, searchParams } = request.nextUrl;
  const decision = decideRoute(hostname, store, { protocol, port, pathname, searchParams });

  switch (decision.kind) {
    case 'platform': {
      const page = platformPage(decision.page, decision.locale);
      return new NextResponse(page.body, { status: page.status, headers: page.headers });
    }
    case 'redirect':
      return NextResponse.redirect(decision.location, 308);
    case 'live':
      // Live pages may not be framed (security §6). Their cache policy is the CDN's (storefront
      // §8); Next.js keeps a `Cache-Control` it finds on a dynamic page's response.
      return NextResponse.rewrite(new URL(decision.rewrite, request.nextUrl), {
        headers: {
          ...(store === null || store === undefined
            ? {}
            : pageCacheHeaders(decision.cacheClass, store.id)),
          'content-security-policy': "frame-ancestors 'none'",
          'x-frame-options': 'DENY',
        },
      });
    case 'draft':
      // Drafts are never cached nor indexed, and only the admin may frame them (storefront §11).
      return NextResponse.rewrite(new URL(decision.rewrite, request.nextUrl), {
        headers: {
          'cache-control': 'private, no-store',
          'x-robots-tag': 'noindex, nofollow',
          'content-security-policy': `frame-ancestors ${adminOrigin}`,
          'referrer-policy': 'no-referrer',
        },
      });
  }
}

export const config = {
  // Everything except Next.js's own assets and endpoints, the health routes, and the curated fonts'
  // files (P3.8.5), which are the same for every store.
  matcher: ['/((?!_next/|__nextjs|fonts/|favicon\\.ico$|healthz$|healthz/api$).*)'],
};

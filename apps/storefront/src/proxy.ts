// The request-interception layer (storefront §6, steps 1 and 2; P3.4.1, P3.4.5, P3.4.6). It resolves
// each request's store from its host through the host map, then answers the platform's own page,
// redirects to the store's primary domain, or rewrites the request into the store's route tree:
// `/live/<store>/…`, or `/draft/<store>/<preview token>/…` in draft mode. Every request passes
// here, so no request reaches a store's pages but through its own host.
import { ApiError } from '@sb/api-client';
import { parseKeyRing } from '@sb/contracts/signed-token';
import { systemClock } from '@sb/core';
import { CART_PATHS, createStorefrontClient } from '@sb/theme-sdk/runtime';
import { type NextRequest, NextResponse } from 'next/server';

import { answers } from './data/answers.ts';
import { createStoreApi } from './data/store-api.ts';
import { env, PLAYGROUND_ENABLED } from './env.ts';
import { logEvent } from './log.ts';
import { platformPage } from './platform-page.ts';
import { lookUpResource } from './render/resources.ts';
import type { NamedResource } from './render/routes.ts';
import { pageCacheHeaders } from './stores/cache-policy.ts';
import { HostMap, normalizeHost, type StoreProfile } from './stores/host.ts';
import { resolveLivePage } from './stores/live-page.ts';
import { decideRoute, isPlaygroundRequest, PLAYGROUND_CART_ROUTE } from './stores/routing.ts';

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

/** How long the proxy waits to learn whether shoppers can see the resource a page names. */
const PAGE_CHECK_TIMEOUT_MS = 2_000;

/**
 * Whether shoppers can see `resource` in the store: the page's own lookup, through the shared
 * cache, so that the page finds the answer there. `true` when the API cannot tell in time: the
 * page then answers 404 itself.
 */
function visibleIn(storeId: string): (resource: NamedResource) => Promise<boolean> {
  return async (resource) => {
    const storefront = createStorefrontClient(
      createStoreApi({
        baseUrl: env.API_URL,
        keys,
        claims: { storeId },
        previewToken: null,
        cache: answers,
        clock: systemClock,
      }),
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => {
        resolve('late');
      }, PAGE_CHECK_TIMEOUT_MS);
    });
    try {
      const found = await Promise.race([lookUpResource(storefront, resource), late]);
      if (found === 'late') {
        logEvent('warn', 'page.check_late', { storeId, type: resource.type });
        return true;
      }
      return found !== null;
    } catch (error) {
      logEvent('warn', 'page.check_failed', { storeId, type: resource.type }, error);
      return true;
    } finally {
      clearTimeout(timer);
    }
  };
}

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
    // Its pages ask for a cart as a store's do.
    const response =
      request.nextUrl.pathname === CART_PATHS.read
        ? NextResponse.rewrite(new URL(PLAYGROUND_CART_ROUTE, request.nextUrl))
        : NextResponse.next();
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
    case 'live': {
      // A page that does not exist is rendered from the theme's 404 template, with its status.
      const answer =
        store === null || store === undefined
          ? { rewrite: decision.rewrite, status: 200 }
          : await resolveLivePage(decision.rewrite, decision.page, visibleIn(store.id));
      // Live pages may not be framed (security §6). Their cache policy is the CDN's (storefront
      // §8); Next.js keeps a `Cache-Control` and a status it finds on a dynamic page's response.
      return NextResponse.rewrite(new URL(answer.rewrite, request.nextUrl), {
        status: answer.status,
        headers: {
          ...(store === null || store === undefined
            ? {}
            : pageCacheHeaders(decision.cacheClass, store.id)),
          'content-security-policy': "frame-ancestors 'none'",
          'x-frame-options': 'DENY',
        },
      });
    }
    case 'shopper-page':
      // Its own route sends the strict policy of its pages: one here would be a second.
      return NextResponse.rewrite(new URL(decision.rewrite, request.nextUrl));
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

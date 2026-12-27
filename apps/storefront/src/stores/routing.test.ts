import { describe, expect, it } from 'vitest';

import type { StoreProfile } from './host.ts';
import { decideRoute, isDemoRequest, isPlaygroundRequest, type RequestAddress } from './routing.ts';

const STORE: StoreProfile = {
  id: 'store_01jxq6fd1ve7t9w5a8m2b3c4d5',
  handle: 'lamps',
  name: 'Lamps',
  status: 'active',
  countryCode: 'DE',
  currencyCode: 'EUR',
  defaultLocale: 'de',
  timezone: 'Europe/Berlin',
  primaryDomain: 'lamps.stores.localhost',
  theme: { id: 'thi_01jxq6fd1ve7t9w5a8m2b3c4d6', slug: 'base', major: 1, themeVersion: '1.0.0' },
  customerAccounts: true,
};

function address(
  path: string,
  held: string | null = null,
  originOf = (hostname: string) => `http://${hostname}:3000`,
): RequestAddress {
  const url = new URL(path, 'http://ignored');
  return {
    originOf,
    pathname: url.pathname,
    searchParams: url.searchParams,
    opens: (accessKey) => accessKey === held,
  };
}

describe('decideRoute', () => {
  it('answers the platform 404 for a host without a store, or no usable host', () => {
    for (const [hostname, store] of [
      [null, STORE],
      ['nobody.example', null],
    ] as const) {
      expect(decideRoute(hostname, store, address('/'))).toEqual({
        kind: 'platform',
        page: 'not-found',
        locale: null,
      });
    }
  });

  it('answers that the store cannot be reached when the API did not answer', () => {
    expect(decideRoute('lamps.stores.localhost', undefined, address('/'))).toEqual({
      kind: 'platform',
      page: 'unreachable',
      locale: null,
    });
  });

  it('redirects another host of the store to its primary domain, keeping path and query', () => {
    expect(decideRoute('www.lamps.example', STORE, address('/products/desk?color=red'))).toEqual({
      kind: 'redirect',
      location: 'http://lamps.stores.localhost:3000/products/desk?color=red',
    });
    const atEdge = address('/', null, (hostname) => `https://${hostname}`);
    expect(decideRoute('www.lamps.example', STORE, atEdge)).toEqual({
      kind: 'redirect',
      location: 'https://lamps.stores.localhost/',
    });
  });

  it('answers the unavailable pages of a suspended or closed store, in its language', () => {
    for (const status of ['suspended', 'closed'] as const) {
      expect(decideRoute(STORE.primaryDomain, { ...STORE, status }, address('/'))).toEqual({
        kind: 'platform',
        page: status,
        locale: 'de',
      });
    }
  });

  it('serves stores in trial, active or past due', () => {
    for (const status of ['trial', 'active', 'past_due'] as const) {
      expect(decideRoute(STORE.primaryDomain, { ...STORE, status }, address('/')).kind).toBe(
        'live',
      );
    }
  });

  it('sends the checkout and an order to the shopper’s own routes', () => {
    const route = (path: string) => decideRoute(STORE.primaryDomain, STORE, address(path));
    for (const path of [
      '/checkout',
      '/checkout/return?payment=pays_1',
      '/orders/abc',
      '/orders/abc/reviews',
      '/email-preferences/abc',
      '/cart/restore/cart_1/abc?code=BACK',
    ]) {
      expect(route(path)).toEqual({
        kind: 'shopper-page',
        rewrite: `/shopper/${STORE.id}${path}`,
      });
    }
    for (const path of ['/checkouts', '/orders', '/orders/abc/def']) {
      expect(route(path).kind, path).toBe('live');
    }
  });

  it('sends the account to the shopper’s own routes, where the store offers one', () => {
    for (const path of ['/account', '/account/addresses/new', '/account/profile?done=saved']) {
      expect(decideRoute(STORE.primaryDomain, STORE, address(path))).toEqual({
        kind: 'shopper-page',
        rewrite: `/shopper/${STORE.id}${path}`,
      });
    }
    const without = { ...STORE, customerAccounts: false };
    for (const [path, store] of [
      ['/account', without],
      ['/accounts', STORE],
    ] as const) {
      expect(decideRoute(STORE.primaryDomain, store, address(path))).toMatchObject({
        kind: 'live',
        page: { kind: 'missing' },
      });
    }
  });

  it('answers that a store without a published theme is not ready', () => {
    expect(decideRoute(STORE.primaryDomain, { ...STORE, theme: null }, address('/'))).toEqual({
      kind: 'platform',
      page: 'not-ready',
      locale: 'de',
    });
  });

  it("rewrites a live request into the store's own route tree, keeping its query", () => {
    expect(decideRoute(STORE.primaryDomain, STORE, address('/search?q=lamp'))).toEqual({
      kind: 'live',
      rewrite: `/live/${STORE.id}/search?q=lamp`,
      cacheClass: 'public-short',
      page: { kind: 'served' },
    });
    expect(decideRoute(STORE.primaryDomain, STORE, address('/'))).toEqual({
      kind: 'live',
      rewrite: `/live/${STORE.id}`,
      cacheClass: 'public',
      page: { kind: 'served' },
    });
  });

  it('keeps another store’s route tree out of reach: the path stays under its own store', () => {
    const decision = decideRoute(STORE.primaryDomain, STORE, address('/live/store_other/'));
    expect(decision).toEqual({
      kind: 'live',
      rewrite: `/live/${STORE.id}/live/store_other/`,
      cacheClass: 'public',
      page: { kind: 'missing', rewrite: `/live/${STORE.id}/missing/live/store_other/` },
    });
  });

  it('rewrites a request with a preview token into the draft tree, without the parameter', () => {
    expect(
      decideRoute(STORE.primaryDomain, STORE, address('/products/desk?preview=v1.k.p.m&size=2')),
    ).toEqual({
      kind: 'draft',
      rewrite: `/draft/${STORE.id}/v1.k.p.m/products/desk?size=2`,
    });
  });

  it('encodes a preview token as one path segment, whatever it holds', () => {
    const decision = decideRoute(STORE.primaryDomain, STORE, address('/?preview=a%2F..%2Fb'));
    expect(decision).toEqual({ kind: 'draft', rewrite: `/draft/${STORE.id}/a%2F..%2Fb` });
  });

  it('answers robots.txt and the sitemaps from their own routes, preview or not (P3.8.3)', () => {
    for (const [path, rewrite] of [
      ['/robots.txt', `/seo/${STORE.id}/robots`],
      ['/sitemap.xml', `/seo/${STORE.id}/sitemap`],
      ['/sitemap.xml?preview=v1.k.p.m', `/seo/${STORE.id}/sitemap`],
      ['/sitemap/pages.xml', `/seo/${STORE.id}/sitemap/pages`],
      ['/sitemap/products-2.xml?x=1', `/seo/${STORE.id}/sitemap/products/2`],
      ['/sitemap/collections-1.xml', `/seo/${STORE.id}/sitemap/collections/1`],
      ['/sitemap/articles-1.xml', `/seo/${STORE.id}/sitemap/articles/1`],
      ['/blogs/news/feed.xml', `/seo/${STORE.id}/feed/news`],
    ] as const) {
      expect(decideRoute(STORE.primaryDomain, STORE, address(path)), path).toEqual({
        kind: 'live',
        rewrite,
        cacheClass: 'public',
        page: { kind: 'served' },
      });
    }
  });

  it('leaves every other address under the store’s pages, also those near a sitemap’s', () => {
    for (const path of [
      '/robots.txt/x',
      '/sitemap/products-0.xml',
      '/seo/x/robots',
      '/Sitemap.xml',
    ]) {
      expect(decideRoute(STORE.primaryDomain, STORE, address(path)), path).toEqual({
        kind: 'live',
        rewrite: `/live/${STORE.id}${path}`,
        cacheClass: 'public',
        page: { kind: 'missing', rewrite: `/live/${STORE.id}/missing${path}` },
      });
    }
  });

  // NFR-COMP-02: a page that does not exist is known before rendering, so that its 404 is
  // rendered on the server, with its status, from the route of the theme's 404 template.
  describe('what a live page needs before it is rendered', () => {
    const pageOf = (path: string) => {
      const decision = decideRoute(STORE.primaryDomain, STORE, address(path));
      if (decision.kind !== 'live') throw new Error(`${path} is not a live page`);
      return decision.page;
    };

    it('serves a route that names no resource as it is', () => {
      for (const path of ['/', '/search', '/search?q=x', '/collections', '/cart']) {
        expect(pageOf(path), path).toEqual({ kind: 'served' });
      }
    });

    it('serves the runtime’s own endpoints, which no template renders', () => {
      for (const path of ['/search/suggest?q=la', '/web-vitals', '/pixels']) {
        expect(pageOf(path), path).toEqual({ kind: 'served' });
      }
    });

    it('leads a channel to its feed, for this moment only (MKT-002)', () => {
      expect(decideRoute(STORE.primaryDomain, STORE, address('/feeds/google.xml'))).toMatchObject({
        kind: 'live',
        rewrite: `/shopper/${STORE.id}/feeds/google`,
        cacheClass: 'private',
      });
      expect(pageOf('/feeds/other.xml')).toMatchObject({ kind: 'missing' });
    });

    it('sends the cart’s endpoints to the shopper’s routes, kept nowhere, in a preview too', () => {
      for (const path of [
        '/cart/data',
        '/cart/add',
        '/cart/change',
        '/cart/discount',
        '/cart/note?preview=tok',
        '/visit',
        '/consent',
        '/pixels/order',
      ]) {
        expect(decideRoute(STORE.primaryDomain, STORE, address(path)), path).toEqual({
          kind: 'live',
          rewrite: `/shopper/${STORE.id}${path}`,
          cacheClass: 'private',
          page: { kind: 'served' },
        });
      }
      expect(pageOf('/cart/other').kind).toBe('missing');
    });

    it('names the resource a route needs, decoded, and where its 404 is', () => {
      expect(pageOf('/products/brass-lamp?variant=v1')).toEqual({
        kind: 'resource',
        resource: { type: 'product', handle: 'brass-lamp' },
        missing: `/live/${STORE.id}/missing/products/brass-lamp`,
      });
      expect(pageOf('/collections/l%C3%A4mpchen')).toEqual({
        kind: 'resource',
        resource: { type: 'collection', handle: 'lämpchen' },
        missing: `/live/${STORE.id}/missing/collections/l%C3%A4mpchen`,
      });
      expect(pageOf('/pages/about').kind).toBe('resource');
    });

    it('knows a path no route serves to be missing without asking the API', () => {
      for (const path of [
        '/products',
        '/products/a/b',
        '/nothing-here',
        '/search/x',
        '/missing',
        '/web-vitals/x',
      ]) {
        expect(pageOf(path), path).toEqual({
          kind: 'missing',
          rewrite: `/live/${STORE.id}/missing${path.split('?')[0] ?? ''}`,
        });
      }
    });

    it('takes a path that does not decode for missing', () => {
      expect(pageOf('/products/%E0%A4%A').kind).toBe('missing');
    });
  });

  it('treats an empty preview parameter as none', () => {
    expect(decideRoute(STORE.primaryDomain, STORE, address('/?preview=')).kind).toBe('live');
  });
});

describe('isPlaygroundRequest', () => {
  const on = { enabled: true, storesDomain: 'stores.localhost' };

  it('serves the playground on the stores domain itself, where it is enabled', () => {
    expect(isPlaygroundRequest('stores.localhost', '/playground', on)).toBe(true);
    expect(isPlaygroundRequest('stores.localhost', '/playground/base/en/default', on)).toBe(true);
  });

  it('never on a store’s host, at another path, or where it is disabled', () => {
    expect(isPlaygroundRequest('lamps.stores.localhost', '/playground/base/en/default', on)).toBe(
      false,
    );
    expect(isPlaygroundRequest(null, '/playground', on)).toBe(false);
    expect(isPlaygroundRequest('stores.localhost', '/playgrounds', on)).toBe(false);
    expect(isPlaygroundRequest('stores.localhost', '/', on)).toBe(false);
    expect(isPlaygroundRequest('stores.localhost', '/playground', { ...on, enabled: false })).toBe(
      false,
    );
  });
});

describe('isDemoRequest', () => {
  it('is a theme’s demo, or its cart, on the stores domain itself', () => {
    const at = (hostname: string | null, path: string) =>
      isDemoRequest(hostname, path, { storesDomain: 'stores.localhost' });
    expect(at('stores.localhost', '/demo/base/en/default/index')).toBe(true);
    // Their pages, and the playground's, ask for a cart as a store's do.
    expect(at('stores.localhost', '/cart/data')).toBe(true);
    expect(at('lamps.stores.localhost', '/cart/data')).toBe(false);
    expect(at('lamps.stores.localhost', '/demo/base/en/default/index')).toBe(false);
    expect(at('stores.localhost', '/demo')).toBe(false);
    expect(at(null, '/demo/base')).toBe(false);
  });
});

describe('a store that asks for a password (TEN-007)', () => {
  const CLOSED: StoreProfile = { ...STORE, isPasswordProtected: true, accessKey: 'key' };
  const decide = (path: string, held: string | null = null, store = CLOSED) =>
    decideRoute(STORE.primaryDomain, store, address(path, held));

  it('leads visitors without it to the page that asks', () => {
    for (const path of [
      '/',
      '/products/desk',
      '/cart/data',
      '/checkout',
      '/checkout?preview=t',
      '/account',
      '/sitemap.xml',
      '/search/suggest?q=a',
      '/no/such/page',
    ]) {
      expect(decide(path), path).toEqual({ kind: 'door', location: '/password' });
      expect(decide(path, 'an old key').kind, path).toBe('door');
    }
  });

  it('shows that page, takes the password, and lets through what has a proof of its own', () => {
    expect(decide('/password')).toMatchObject({ kind: 'live', cacheClass: 'private' });
    expect(decide('/password?wrong=1')).toMatchObject({
      rewrite: `/live/${STORE.id}/password?wrong=1`,
    });
    expect(decide('/password/open')).toMatchObject({
      rewrite: `/shopper/${STORE.id}/password/open`,
    });
    expect(decide('/robots.txt').kind).toBe('live');
    expect(decide('/orders/token').kind).toBe('shopper-page');
    expect(decide('/email-preferences/token').kind).toBe('shopper-page');
    expect(decide('/?preview=token')).toMatchObject({ kind: 'draft' });
    expect(decide('/cart/data?preview=token').kind).toBe('live');
  });

  it('is open to those who gave it, and keeps none of its pages for others', () => {
    for (const path of ['/', '/search', '/collections/all?sort=title', '/sitemap.xml']) {
      expect(decide(path, 'key'), path).toMatchObject({ kind: 'live', cacheClass: 'private' });
    }
    expect(decide('/password', 'key')).toEqual({ kind: 'door', location: '/' });
  });

  it('has no such page while it is open to everybody, but in a preview', () => {
    expect(decide('/password', null, STORE)).toEqual({ kind: 'door', location: '/' });
    expect(decide('/password?preview=token', null, STORE)).toMatchObject({ kind: 'draft' });
    expect(decide('/', null, STORE)).toMatchObject({ cacheClass: 'public' });
  });
});

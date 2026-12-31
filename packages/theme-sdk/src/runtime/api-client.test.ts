import { createApiClient } from '@sb/api-client';
import { THEME_DATA_ROUTES } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import type { ProductListing } from '../data/listing.ts';
import { createStorefrontClient } from './api-client.ts';

const PRODUCT = 'prod_01jcz7m3k8e4rt5v6w7x8y9zab';
const OTHER = 'prod_01jcz7m3k8e4rt5v6w7x8y9zac';
const COLLECTION = 'col_01jcz7m3k8e4rt5v6w7x8y9zab';

const REVIEW = {
  rating: 4,
  title: 'Bright',
  body: '',
  authorName: 'Ada',
  createdAt: '2026-12-01T12:00:00.000Z',
};
const summary = (id: string) => ({
  id,
  handle: 'lantern',
  title: 'Lantern',
  vendor: null,
  featuredImage: null,
  price: { amount: 1_000, currency: 'EUR' },
  compareAtPrice: null,
  priceVaries: false,
  available: true,
  rating: null,
  secondImage: null,
  options: [{ name: 'Size', values: ['S', 'M'] }],
  variants: [
    { id: 'var_01jcz7m3k8e4rt5v6w7x8y9zab', options: ['S'], available: true },
    { id: 'var_01jcz7m3k8e4rt5v6w7x8y9zac', options: ['M'], available: false },
  ],
});
const updatedAt = '2026-12-14T12:00:00.000Z';
const seo = { title: null, description: null };
const collection = {
  id: COLLECTION,
  handle: 'lamps',
  title: 'Lamps',
  descriptionHtml: '<p>Light</p>',
  image: null,
  metafields: [],
  seo,
  templateSuffix: null,
  updatedAt,
};
const page = { nextCursor: null, hasMore: false };

/** The client over an API that answers each address from `answers`, and 404 to any other. */
function clientOf(answers: Readonly<Record<string, unknown>>, missing = 404) {
  const asked: string[] = [];
  const api = createApiClient(THEME_DATA_ROUTES, {
    baseUrl: 'https://api.example',
    fetch: (input) => {
      const url = decodeURIComponent(
        new Request(input).url.replace('https://api.example/storefront/v1', ''),
      );
      asked.push(url);
      const body = answers[url];
      return Promise.resolve(
        body === undefined ? new Response('', { status: missing }) : Response.json(body),
      );
    },
  });
  return { storefront: createStorefrontClient(api), asked };
}

describe('createStorefrontClient', () => {
  it('reads a list that was kept from before products had choices in lists', async () => {
    const choices = new Set(['secondImage', 'options', 'variants']);
    const before = Object.fromEntries(
      Object.entries(summary(PRODUCT)).filter(([key]) => !choices.has(key)),
    );
    const { storefront } = clientOf({
      [`/products?ids=${PRODUCT}`]: { data: [before], page: { nextCursor: null, hasMore: false } },
    });
    expect(await storefront.products.list([PRODUCT])).toEqual([
      { ...before, secondImage: null, options: [], variants: [] },
    ]);
  });

  it('finds a product or collection by handle and by identifier, or null', async () => {
    const product = {
      ...summary(PRODUCT),
      descriptionHtml: '<p>Folded</p>',
      productType: null,
      tags: [],
      images: [],
      options: [],
      metafields: [],
      variants: [
        {
          id: 'var_01jcz7m3k8e4rt5v6w7x8y9zab',
          title: 'Default',
          sku: null,
          options: [],
          price: { amount: 1_000, currency: 'EUR' },
          compareAtPrice: null,
          available: true,
          imageId: null,
          metafields: [],
        },
      ],
      seo,
      templateSuffix: null,
      publishedAt: null,
      updatedAt,
    };
    const { storefront } = clientOf({
      '/products/lantern': product,
      [`/products/${PRODUCT}`]: product,
      '/collections/lamps': collection,
    });

    expect(await storefront.products.get({ handle: 'lantern' })).toEqual(product);
    expect(await storefront.products.get({ id: PRODUCT })).toEqual(product);
    expect(await storefront.products.get({ id: OTHER })).toBeNull();
    expect(await storefront.collections.get({ handle: 'lamps' })).toEqual(collection);
    expect(await storefront.collections.get({ handle: 'gone' })).toBeNull();
  });

  it('reads lists by identifier, and asks nothing for an empty one', async () => {
    const { storefront, asked } = clientOf({
      [`/products?ids=${PRODUCT},${OTHER}`]: { data: [summary(PRODUCT)], page },
      [`/collections?ids=${COLLECTION}`]: { data: [collection], page },
      '/collections?limit=8': { data: [collection], page },
    });

    expect(await storefront.products.list([PRODUCT, OTHER])).toEqual([summary(PRODUCT)]);
    expect(await storefront.collections.list([COLLECTION])).toEqual([collection]);
    expect(await storefront.collections.all({ limit: 8 })).toEqual([collection]);
    const before = asked.length;
    expect(await storefront.products.list([])).toEqual([]);
    expect(await storefront.collections.list([])).toEqual([]);
    expect(asked).toHaveLength(before);
  });

  it('reads related products and a collection’s, none for what is gone', async () => {
    const { storefront } = clientOf({
      [`/products/${PRODUCT}/recommendations?limit=4`]: { data: [summary(OTHER)] },
      [`/products/${PRODUCT}/reviews?limit=3`]: {
        data: [REVIEW],
        page,
        rating: { average: 4, count: 1 },
      },
      [`/collections/${COLLECTION}/products?limit=2`]: {
        data: [summary(PRODUCT)],
        page,
        facets: null,
      },
    });

    expect(await storefront.products.recommendations(PRODUCT, { limit: 4 })).toEqual([
      summary(OTHER),
    ]);
    expect(await storefront.collections.products(COLLECTION, { limit: 2 })).toEqual([
      summary(PRODUCT),
    ]);
    expect(await storefront.products.recommendations(OTHER)).toEqual([]);
    expect(await storefront.products.reviews(PRODUCT, { limit: 3 })).toEqual({
      rating: { average: 4, count: 1 },
      reviews: [REVIEW],
    });
    expect(await storefront.products.reviews(OTHER)).toEqual({ rating: null, reviews: [] });
    expect(await storefront.collections.products(COLLECTION)).toEqual([]);
  });

  it('rejects when the API cannot answer, which is not the same as nothing there', async () => {
    const { storefront } = clientOf({}, 503);

    await expect(storefront.products.get({ id: PRODUCT })).rejects.toThrow('503');
    await expect(storefront.collections.products(COLLECTION)).rejects.toThrow('503');
  });

  it('finds a menu by handle or identifier, or null', async () => {
    const menu = {
      id: 'menu_01jcz7m3k8e4rt5v6w7x8y9za1',
      handle: 'main-menu',
      title: 'Main menu',
      items: [{ title: 'Shop', href: '/collections', items: [] }],
    };
    const { storefront, asked } = clientOf({
      '/menus/main-menu': menu,
      [`/menus/${menu.id}`]: menu,
    });

    expect(await storefront.menus.get({ handle: 'main-menu' })).toEqual(menu);
    expect(await storefront.menus.get({ id: menu.id })).toEqual(menu);
    expect(await storefront.menus.get({ handle: 'gone' })).toBeNull();
    expect(asked).toEqual(['/menus/main-menu', `/menus/${menu.id}`, '/menus/gone']);
  });

  it('reads pages, blogs and articles, and starts again after a stale cursor (P5-WP6)', async () => {
    const seo = { title: null, description: null };
    const updatedAt = '2026-12-24T10:00:00.000Z';
    const page = {
      id: 'page_01h455vb4pex5vsknk084sn02q',
      handle: 'about',
      title: 'About',
      bodyHtml: '<p>Hello</p>',
      seo,
      templateSuffix: 'wide',
      updatedAt,
    };
    const blog = {
      id: 'blog_01h455vb4pex5vsknk084sn02q',
      handle: 'news',
      title: 'News',
      seo,
      templateSuffix: null,
      updatedAt,
    };
    const summary = {
      id: 'art_01h455vb4pex5vsknk084sn02q',
      handle: 'first',
      blog: { id: blog.id, handle: 'news', title: 'News' },
      title: 'First',
      excerpt: null,
      authorName: null,
      tags: [],
      image: null,
      publishedAt: updatedAt,
    };
    const article = { ...summary, bodyHtml: '<p>One</p>', seo, templateSuffix: null, updatedAt };
    const list = { data: [summary], page: { nextCursor: 'next', hasMore: true } };
    const { storefront, asked } = clientOf({
      '/pages/about': page,
      [`/pages?ids=${page.id}`]: { data: [{ id: page.id, handle: 'about', title: 'About' }] },
      '/blogs': { data: [blog] },
      '/blogs/news': blog,
      '/blogs/news/articles?limit=3': list,
      '/blogs/news/articles/first': article,
    });
    const news = { handle: 'news' };
    expect(await storefront.pages.get({ handle: 'about' })).toEqual(page);
    expect(await storefront.pages.get({ handle: 'gone' })).toBeNull();
    expect(await storefront.pages.list([page.id])).toMatchObject([{ handle: 'about' }]);
    expect(await storefront.pages.list([])).toEqual([]);
    expect(await storefront.blogs.all()).toEqual([blog]);
    expect(await storefront.blogs.get(news)).toEqual(blog);
    expect(await storefront.blogs.articles(news, { limit: 3 })).toEqual({
      articles: [summary],
      nextCursor: 'next',
    });
    expect(await storefront.blogs.articles({ handle: 'gone' })).toBeNull();
    expect(await storefront.blogs.article(news, { handle: 'first' })).toEqual(article);
    expect(await storefront.blogs.article(news, { handle: 'gone' })).toBeNull();
    expect(asked).toContain('/blogs/news/articles?limit=3');
  });

  describe('listings and search', () => {
    const NOTHING: ProductListing = {
      sort: null,
      available: null,
      vendors: [],
      productTypes: [],
      tags: [],
      options: [],
      price: { min: null, max: null },
      cursor: null,
    };
    const filtered: ProductListing = {
      ...NOTHING,
      sort: 'price',
      vendors: ['Acme'],
      options: [{ name: 'Size', values: ['L'] }],
      cursor: 'c2',
    };
    const facets = {
      vendors: [{ value: 'Acme', count: 1 }],
      productTypes: [],
      tags: [],
      availability: { available: 1, unavailable: 0 },
      price: null,
      options: [{ name: 'Size', values: [{ value: 'L', count: 1 }] }],
    };

    /** The client over an API that answers each address with what `answer` gives. */
    function answering(answer: (url: string) => Response) {
      const asked: string[] = [];
      const api = createApiClient(THEME_DATA_ROUTES, {
        baseUrl: 'https://api.example',
        fetch: (input) => {
          const url = decodeURIComponent(
            new Request(input).url.replace('https://api.example/storefront/v1', ''),
          );
          asked.push(url);
          return Promise.resolve(answer(url));
        },
      });
      return { storefront: createStorefrontClient(api), asked };
    }
    const problem = (status: number) =>
      Response.json(
        { type: 'about:blank', title: 'No', status, code: 'x', detail: 'x', errors: [], meta: {} },
        { status },
      );
    const listed = (extra = {}) =>
      Response.json({
        data: [summary(PRODUCT)],
        page: { nextCursor: 'n', hasMore: true },
        ...extra,
      });

    it('ask for a collection’s page as the shopper chose it', async () => {
      const { storefront, asked } = answering(() => listed({ facets }));

      const page = await storefront.collections.listing(COLLECTION, filtered, {
        limit: 12,
        facets: true,
      });

      expect(page).toEqual({
        products: [summary(PRODUCT)],
        facets,
        nextCursor: 'n',
        filtersUnavailable: false,
      });
      expect(asked).toEqual([
        `/collections/${COLLECTION}/products?sort=price&vendor=Acme&option=Size:L&cursor=c2&limit=12&facets=true`,
      ]);
    });

    it('show the collection without filters while they cannot be applied', async () => {
      const { storefront, asked } = answering((url) =>
        url.includes('vendor=') ? problem(503) : listed({ facets: null }),
      );

      const page = await storefront.collections.listing(COLLECTION, filtered, { facets: true });

      expect(page).toMatchObject({ filtersUnavailable: true, facets: null });
      expect(asked.at(-1)).toBe(`/collections/${COLLECTION}/products?sort=price`);
    });

    it('start again from the first page when a cursor is refused', async () => {
      const { storefront, asked } = answering((url) =>
        url.includes('cursor=') ? problem(422) : listed({ facets: null }),
      );

      expect(await storefront.collections.listing(COLLECTION, filtered)).toMatchObject({
        filtersUnavailable: false,
      });
      expect(asked).toHaveLength(2);
      expect(asked[1]).not.toContain('cursor=');
    });

    it('find no collection that is not shown, and fail on what is not a pause', async () => {
      const { storefront } = answering(() => problem(404));
      const failing = answering(() => problem(503)).storefront;

      expect(await storefront.collections.listing(COLLECTION, NOTHING)).toBeNull();
      await expect(failing.collections.listing(COLLECTION, NOTHING)).rejects.toThrow();
      await expect(
        answering(() => problem(422)).storefront.collections.listing(COLLECTION, NOTHING),
      ).rejects.toThrow();
    });

    it('find the 404 of a collection gone meanwhile when it falls back', async () => {
      const { storefront } = answering((url) =>
        url.includes('vendor=') ? problem(503) : problem(404),
      );

      expect(await storefront.collections.listing(COLLECTION, filtered)).toBeNull();
    });

    it('search with the words and the listing, and say when search is unavailable', async () => {
      const found = answering(() => listed({ total: 31, facets: null }));
      const down = answering(() => problem(503)).storefront;
      const broken = answering(() => problem(500)).storefront;

      expect(await found.storefront.search.products('desk lamp', filtered)).toEqual({
        status: 'found',
        products: [summary(PRODUCT)],
        facets: null,
        nextCursor: 'n',
        total: 31,
      });
      expect(found.asked).toEqual([
        '/search?q=desk+lamp&sort=price&vendor=Acme&option=Size:L&cursor=c2',
      ]);
      expect(await down.search.products('lamp', NOTHING)).toEqual({ status: 'unavailable' });
      await expect(broken.search.products('lamp', NOTHING)).rejects.toThrow();
    });
  });
});

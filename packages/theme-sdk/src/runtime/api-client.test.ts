import { createApiClient } from '@sb/api-client';
import { STOREFRONT_ROUTES } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { createStorefrontClient } from './api-client.ts';

const PRODUCT = 'prod_01jcz7m3k8e4rt5v6w7x8y9zab';
const OTHER = 'prod_01jcz7m3k8e4rt5v6w7x8y9zac';
const COLLECTION = 'col_01jcz7m3k8e4rt5v6w7x8y9zab';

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
});
const updatedAt = '2026-12-14T12:00:00.000Z';
const seo = { title: null, description: null };
const collection = {
  id: COLLECTION,
  handle: 'lamps',
  title: 'Lamps',
  descriptionHtml: '<p>Light</p>',
  image: null,
  seo,
  updatedAt,
};
const page = { nextCursor: null, hasMore: false };

/** The client over an API that answers each address from `answers`, and 404 to any other. */
function clientOf(answers: Readonly<Record<string, unknown>>, missing = 404) {
  const asked: string[] = [];
  const api = createApiClient(STOREFRONT_ROUTES, {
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
  it('finds a product or collection by handle and by identifier, or null', async () => {
    const product = {
      ...summary(PRODUCT),
      descriptionHtml: '<p>Folded</p>',
      productType: null,
      tags: [],
      images: [],
      options: [],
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
        },
      ],
      seo,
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

  it('has no pages until the API has them', async () => {
    const { storefront, asked } = clientOf({});

    expect(await storefront.pages.get({ handle: 'about' })).toBeNull();
    expect(asked).toEqual([]);
  });
});

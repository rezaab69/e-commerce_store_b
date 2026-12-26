import { parseKeyRing } from '@sb/contracts/signed-token';
import { manualClock } from '@sb/core';
import { defineSection, defineTheme, s } from '@sb/theme-sdk';
import { createStorefrontClient } from '@sb/theme-sdk/runtime';
import { describe, expect, it, vi } from 'vitest';

import { createStoreApi } from '../data/store-api.ts';
import {
  loadLayout,
  loadPage,
  loadStore,
  loadTemplate,
  NOT_FOUND_ROUTE,
  templateKeyOf,
  type StoreSnapshot,
} from './page-data.ts';
import { matchRoute } from './routes.ts';

const STORE_ID = 'store_01jxq6fd1ve7t9w5a8m2b3c4d5';
const THEME_ID = 'thi_01jxq6fd1ve7t9w5a8m2b3c4d6';
const PRODUCT_ID = 'prod_01jxq6fd1ve7t9w5a8m2b3c4d7';
const COLLECTION_ID = 'col_01jxq6fd1ve7t9w5a8m2b3c4d8';
const LOGO_ID = 'med_01jxq6fd1ve7t9w5a8m2b3c4d9';
const OTHER_IMAGE_ID = 'med_01jxq6fd1ve7t9w5a8m2b3c4da';

const STORE = {
  id: STORE_ID,
  handle: 'lamps',
  name: 'Lamps',
  status: 'active',
  countryCode: 'US',
  currencyCode: 'USD',
  defaultLocale: 'en',
  timezone: 'UTC',
  primaryDomain: 'lamps.stores.localhost',
  theme: { id: THEME_ID, slug: 'base', major: 1, themeVersion: '1.0.0' },
  customerAccounts: true,
};

function image(id: string) {
  return {
    id,
    url: `https://img.test/${id}/640`,
    width: 640,
    height: 480,
    alt: 'Logo',
    focalPoint: null,
    sizes: [{ width: 640, url: `https://img.test/${id}/640` }],
    placeholder: '#c0c0c0',
  };
}

const THEME = {
  ...STORE.theme,
  settings: { colorAccent: '#123456' },
  templates: ['index', 'product', 'group.header', 'group.footer', '404'],
  draft: false,
  images: [],
};

const SEO = { title: null, description: null };
const MONEY = { amount: 1200, currency: 'USD' };

const PRODUCT = {
  id: PRODUCT_ID,
  handle: 'desk-lamp',
  title: 'Desk lamp',
  vendor: null,
  featuredImage: null,
  price: MONEY,
  compareAtPrice: null,
  priceVaries: false,
  available: true,
  descriptionHtml: '<p>Bright</p>',
  productType: null,
  tags: [],
  images: [],
  options: [],
  variants: [
    {
      id: 'var_01jxq6fd1ve7t9w5a8m2b3c4db',
      title: 'Default',
      sku: null,
      options: [],
      price: MONEY,
      compareAtPrice: null,
      available: true,
      imageId: null,
    },
  ],
  seo: SEO,
  publishedAt: null,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const COLLECTION = {
  id: COLLECTION_ID,
  handle: 'lamps',
  title: 'Lamps',
  descriptionHtml: '',
  image: null,
  seo: SEO,
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function template(key: string, document: unknown, images: unknown[] = []) {
  return { themeId: THEME_ID, key, document, images };
}

const HEADER = {
  schemaVersion: 1,
  sections: {
    header: {
      type: 'header',
      settings: { logo: { mediaId: LOGO_ID, alt: 'Our logo' }, logoWidth: 200 },
    },
  },
  order: ['header'],
};

const INDEX = {
  schemaVersion: 1,
  sections: { intro: { type: 'rich-text', settings: { alignment: 'center' } } },
  order: ['intro'],
};

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

function apiWith(routes: Record<string, Reply | ((url: URL) => Reply)>) {
  const fetch = vi.fn<typeof globalThis.fetch>((input) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const route = routes[url.pathname.replace('/storefront/v1', '')];
    const reply = typeof route === 'function' ? route(url) : route;
    const { status, body } = reply ?? {
      status: 404,
      body: { type: 'about:blank', title: 'Not found', status: 404 },
    };
    return Promise.resolve(
      Response.json(body, {
        status,
        headers: { 'content-type': status < 400 ? 'application/json' : 'application/problem+json' },
      }),
    );
  });
  const api = createStoreApi({
    baseUrl: 'http://api.test',
    keys: parseKeyRing(`test:${'ab'.repeat(32)}`),
    claims: { storeId: STORE_ID },
    clock: manualClock(new Date('2026-12-15T10:00:00.000Z')),
    fetch,
  });
  return { api, storefront: createStorefrontClient(api), fetch };
}

const ok = (body: unknown): Reply => ({ status: 200, body });

const BASE_ROUTES = {
  '/store': ok(STORE),
  '/theme': ok(THEME),
  '/theme/templates/index': ok(template('index', INDEX)),
  '/theme/templates/product': ok(
    template('product', { schemaVersion: 1, sections: {}, order: [] }),
  ),
  '/theme/templates/404': ok(template('404', { schemaVersion: 1, sections: {}, order: [] })),
  '/theme/templates/group.header': ok(
    template('group.header', HEADER, [image(LOGO_ID), image(OTHER_IMAGE_ID)]),
  ),
  '/theme/templates/group.footer': ok(
    template('group.footer', {
      schemaVersion: 1,
      sections: { footer: { type: 'footer' } },
      order: ['footer'],
    }),
  ),
  [`/products/desk-lamp`]: ok(PRODUCT),
  [`/collections/lamps`]: ok(COLLECTION),
};

async function snapshotOf(routes = BASE_ROUTES): Promise<StoreSnapshot> {
  const { api } = apiWith(routes);
  const load = await loadStore(api, { draft: false });
  if (load.kind !== 'ready') throw new Error('Not ready');
  return load.snapshot;
}

describe('loadStore', () => {
  it('reads the store and its theme, and finds the theme’s code', async () => {
    const snapshot = await snapshotOf();

    expect(snapshot.store.name).toBe('Lamps');
    expect(snapshot.theme.settings).toEqual({ colorAccent: '#123456' });
    expect(snapshot.definition.name).toBe('base');
  });

  it('says a draft’s preview token was refused, and lets other failures through', async () => {
    const refused = { status: 401, body: { type: 'about:blank', title: 'No', status: 401 } };
    const { api } = apiWith({ ...BASE_ROUTES, '/theme': refused });

    expect(await loadStore(api, { draft: true })).toEqual({ kind: 'preview-refused' });
    await expect(loadStore(api, { draft: false })).rejects.toMatchObject({ status: 401 });
  });

  it('fails for a theme this storefront does not ship', async () => {
    const { api } = apiWith({ ...BASE_ROUTES, '/theme': ok({ ...THEME, slug: 'unknown' }) });
    await expect(loadStore(api, { draft: false })).rejects.toThrow(/does not ship/);
  });
});

describe('loadTemplate', () => {
  it('is null for a template the theme does not have', async () => {
    const { api } = apiWith(BASE_ROUTES);
    expect(await loadTemplate(api, 'product.gift', () => undefined)).toBeNull();
  });

  it('renders a document it cannot read as empty, and reports it', async () => {
    const onInvalid = vi.fn();
    const { api } = apiWith({
      ...BASE_ROUTES,
      '/theme/templates/index': ok(template('index', { schemaVersion: 9, sections: {} })),
    });

    expect(await loadTemplate(api, 'index', onInvalid)).toEqual({
      document: { schemaVersion: 1, sections: {}, order: [] },
      images: [],
    });
    expect(onInvalid).toHaveBeenCalledWith('index');
  });
});

describe('loadLayout', () => {
  it('resolves the global settings and the groups, images included', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith(BASE_ROUTES);

    const layout = await loadLayout(api, storefront, snapshot, () => undefined);

    expect(layout.settings).toMatchObject({ colorAccent: '#123456', colorBackground: '#ffffff' });
    const header = layout.header?.sections[0];
    expect(header?.settings).toMatchObject({
      logo: { id: LOGO_ID, alt: 'Our logo', width: 640 },
      logoWidth: 200,
    });
    expect(layout.footer?.sections.map(({ type }) => type)).toEqual(['footer']);
  });

  it('renders an image setting empty when the API did not answer its image', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith({
      ...BASE_ROUTES,
      '/theme/templates/group.header': ok(template('group.header', HEADER, [])),
    });

    const layout = await loadLayout(api, storefront, snapshot, () => undefined);
    expect(layout.header?.sections[0]?.settings.logo).toBeNull();
  });
});

describe('loadPage', () => {
  it('resolves the template of the home page, with its route context', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith(BASE_ROUTES);

    const page = await loadPage(
      api,
      storefront,
      snapshot,
      { match: matchRoute([]), path: '/', query: { q: ['ignored'] } },
      () => undefined,
    );

    expect(page).toMatchObject({
      kind: 'page',
      template: {
        sections: [{ id: 'intro', type: 'rich-text', settings: { alignment: 'center' } }],
      },
      route: { templateKey: 'index', path: '/', resource: null, searchParams: {}, query: {} },
    });
  });

  it('names the product a product page shows', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith(BASE_ROUTES);

    const page = await loadPage(
      api,
      storefront,
      snapshot,
      {
        match: matchRoute(['products', 'desk-lamp']),
        path: '/products/desk-lamp',
        query: {},
      },
      () => undefined,
    );

    expect(page).toMatchObject({
      kind: 'page',
      route: {
        templateKey: 'product',
        resource: { type: 'product', id: PRODUCT_ID, handle: 'desk-lamp' },
      },
    });
  });

  it('passes the query on to the routes that read one', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith({
      ...BASE_ROUTES,
      '/theme/templates/collection': ok(template('collection', INDEX)),
    });

    const page = await loadPage(
      api,
      storefront,
      snapshot,
      {
        match: matchRoute(['collections', 'lamps']),
        path: '/collections/lamps',
        query: { sort: ['price'], vendor: ['Acme', 'Lamp Works'] },
      },
      () => undefined,
    );

    expect(page).toMatchObject({
      route: {
        searchParams: { sort: 'price', vendor: 'Acme' },
        query: { sort: ['price'], vendor: ['Acme', 'Lamp Works'] },
      },
    });
  });

  it('is not found for an unknown path, a resource shoppers cannot see, or a missing template', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith(BASE_ROUTES);
    for (const [segments, path] of [
      [['nothing', 'here'], '/nothing/here'],
      [['products', 'draft-lamp'], '/products/draft-lamp'],
      [['pages', 'about'], '/pages/about'],
      [['blogs', 'news'], '/blogs/news'],
      [['cart'], '/cart'],
    ] as const) {
      const page = await loadPage(
        api,
        storefront,
        snapshot,
        { match: matchRoute(segments), path, query: {} },
        () => undefined,
      );
      expect(page, path).toEqual({ kind: 'not-found' });
    }
  });

  it('shows a resource with the alternate template it names, if the theme has it (THM-010)', async () => {
    const gift = { schemaVersion: 1, sections: { note: { type: 'rich-text' } }, order: ['note'] };
    const pageWith = async (templates: readonly string[], suffix: string) => {
      const routes = {
        ...BASE_ROUTES,
        '/theme': ok({ ...THEME, templates }),
        '/theme/templates/product.gift': ok(template('product.gift', gift)),
        '/products/desk-lamp': ok({ ...PRODUCT, templateSuffix: suffix }),
      };
      const snapshot = await snapshotOf(routes);
      const { api, storefront } = apiWith(routes);
      return loadPage(
        api,
        storefront,
        snapshot,
        { match: matchRoute(['products', 'desk-lamp']), path: '/products/desk-lamp', query: {} },
        () => undefined,
      );
    };
    expect(await pageWith([...THEME.templates, 'product.gift'], 'gift')).toMatchObject({
      route: { templateKey: 'product.gift' },
      template: { sections: [{ type: 'rich-text' }] },
    });
    expect(await pageWith([...THEME.templates, 'product.gift'], 'gone')).toMatchObject({
      route: { templateKey: 'product' },
    });
    expect(await pageWith(THEME.templates, 'gift')).toMatchObject({
      route: { templateKey: 'product' },
    });
  });

  it('lets the editor ask for a template of the same type, and for no other', () => {
    const templates = ['product', 'product.gift', 'page', 'page.wide'];
    const keyFor = (suffix: string | null, asked: string | null) =>
      templateKeyOf('page', templates, { suffix, asked });
    expect(keyFor(null, 'page.wide')).toBe('page.wide');
    expect(keyFor('wide', null)).toBe('page.wide');
    expect(keyFor(null, 'product.gift')).toBe('page');
    expect(keyFor(null, 'page.gone')).toBe('page');
  });

  it('renders the theme’s 404 template for a page not found', async () => {
    const snapshot = await snapshotOf();
    const { api, storefront } = apiWith(BASE_ROUTES);

    const page = await loadPage(
      api,
      storefront,
      snapshot,
      { match: NOT_FOUND_ROUTE, path: '/nothing', query: {} },
      () => undefined,
    );
    expect(page).toMatchObject({ kind: 'page', route: { templateKey: '404', path: '/nothing' } });
  });

  it('resolves links to what shoppers can see', async () => {
    const snapshot = await snapshotOf();
    const linking = {
      schemaVersion: 1,
      sections: {
        intro: { type: 'button', settings: { button: { type: 'product', id: PRODUCT_ID } } },
        more: { type: 'button', settings: { button: { type: 'collection', id: COLLECTION_ID } } },
        gone: {
          type: 'button',
          settings: { button: { type: 'product', id: 'prod_01jxq6fd1ve7t9w5a8m2b3c4dc' } },
        },
        page: {
          type: 'button',
          settings: { button: { type: 'page', id: 'page_01jxq6fd1ve7t9w5a8m2b3c4dd' } },
        },
        hidden: {
          type: 'button',
          settings: { button: { type: 'page', id: 'page_01jxq6fd1ve7t9w5a8m2b3c4de' } },
        },
        blog: {
          type: 'button',
          settings: { button: { type: 'blog', id: 'blog_01jxq6fd1ve7t9w5a8m2b3c4df' } },
        },
        fixed: { type: 'button', settings: { button: { type: 'search' } } },
      },
      order: ['intro', 'more', 'gone', 'page', 'hidden', 'blog', 'fixed'],
    };
    const buttonTheme = defineTheme({
      name: 'buttons',
      version: '1.0.0',
      sections: [
        defineSection({
          type: 'button',
          name: 'Button',
          settings: { button: s.link({ label: 'Link' }) },
          Component: () => null,
        }),
      ],
    });
    const { api, storefront } = apiWith({
      ...BASE_ROUTES,
      '/theme/templates/index': ok(template('index', linking)),
      '/products': (url) =>
        ok({
          data: url.searchParams.get('ids') === null ? [] : [PRODUCT],
          page: { nextCursor: null, hasMore: false },
        }),
      '/collections': ok({ data: [COLLECTION], page: { nextCursor: null, hasMore: false } }),
      '/pages': ok({
        data: [{ id: 'page_01jxq6fd1ve7t9w5a8m2b3c4dd', handle: 'about', title: 'About' }],
      }),
      '/blogs': ok({
        data: [
          {
            id: 'blog_01jxq6fd1ve7t9w5a8m2b3c4df',
            handle: 'news',
            title: 'News',
            seo: SEO,
            templateSuffix: null,
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
      }),
    });

    const page = await loadPage(
      api,
      storefront,
      { ...snapshot, definition: buttonTheme },
      { match: matchRoute([]), path: '/', query: {} },
      () => undefined,
    );

    if (page.kind !== 'page') throw new Error('Not found');
    expect(page.template.sections.map(({ settings }) => settings.button)).toEqual([
      { href: '/products/desk-lamp' },
      { href: '/collections/lamps' },
      null,
      { href: '/pages/about' },
      null,
      { href: '/blogs/news' },
      { href: '/search' },
    ]);
  });
});

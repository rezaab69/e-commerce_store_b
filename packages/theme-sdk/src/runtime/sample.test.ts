import { STOREFRONT_ROUTES } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { theme } from '../../test/fixture-theme/theme.tsx';
import { resolveTemplate } from '../document/resolve.ts';
import { validateTemplate } from '../document/validate.ts';
import { isResourceId } from '../values.ts';
import {
  SAMPLE,
  sampleDocument,
  sampleReferences,
  sampleRoute,
  sampleStorefront,
  withSampleSettings,
} from './sample.ts';
import { fashionSample } from './sample-fashion.ts';

const routes = Object.fromEntries(STOREFRONT_ROUTES.map((route) => [route.operationId, route]));
const answer = (operationId: string) => routes[operationId]?.responses[200];

describe('the sample store', () => {
  it('holds what the Storefront API could answer', () => {
    for (const product of SAMPLE.products) {
      expect(answer('getStorefrontProduct')?.safeParse(product).success, product.handle).toBe(true);
    }
    for (const collection of SAMPLE.collections) {
      expect(answer('getStorefrontCollection')?.safeParse(collection).success).toBe(true);
    }
    for (const id of [SAMPLE.ids.menu, SAMPLE.ids.page, SAMPLE.images.red.id]) {
      expect(
        isResourceId('menu', id) || isResourceId('page', id) || isResourceId('media', id),
      ).toBe(true);
    }
  });

  it('has a 3 × 4 matrix with one missing and some sold-out combinations', () => {
    const { variants } = SAMPLE.product;
    expect(variants).toHaveLength(11);
    expect(new Set(variants.map(({ id }) => id)).size).toBe(11);
    expect(variants.find(({ title }) => title === 'L / Black')).toBeUndefined();
    expect(variants.filter(({ available }) => !available).map(({ title }) => title)).toEqual([
      'S / Blue',
      'M / Green',
      'M / Blue',
      'L / Blue',
    ]);
  });

  it('answers lookups, lists and recommendations', async () => {
    const storefront = sampleStorefront();
    expect((await storefront.products.get({ handle: 'paper-lantern' }))?.id).toBe(
      SAMPLE.ids.lantern,
    );
    expect(await storefront.products.get({ id: 'prod_01jcz7m3k8e4rt5v6w7x8y9zzz' })).toBeNull();
    expect(
      (await storefront.products.list([SAMPLE.ids.mug, SAMPLE.ids.lamp])).map(({ id }) => id),
    ).toEqual([SAMPLE.ids.mug, SAMPLE.ids.lamp]);
    expect(
      await storefront.products.recommendations(SAMPLE.ids.lantern, { limit: 2 }),
    ).toHaveLength(2);
    expect(await storefront.products.recommendations(SAMPLE.ids.lantern)).toHaveLength(3);
    expect((await storefront.collections.get({ id: SAMPLE.ids.kitchen }))?.title).toBe('Kitchen');
    expect(await storefront.collections.list([SAMPLE.ids.living])).toHaveLength(1);
    expect(await storefront.collections.all({ limit: 2 })).toHaveLength(2);
    expect(await storefront.collections.all()).toHaveLength(3);
    expect(await storefront.collections.products(SAMPLE.ids.lighting, { limit: 3 })).toHaveLength(
      3,
    );
    expect(await storefront.collections.products(SAMPLE.ids.lighting)).toHaveLength(4);
    expect(await storefront.collections.products('col_01jcz7m3k8e4rt5v6w7x8y9zzz')).toEqual([]);
    expect((await storefront.menus.get({ handle: 'main-menu' }))?.items).toHaveLength(4);
    expect((await storefront.pages.get({ handle: 'about' }))?.title).toBe('About us');
  });
});

describe('the sample store’s listings', () => {
  const NOTHING = {
    sort: null,
    available: null,
    vendors: [],
    productTypes: [],
    tags: [],
    options: [],
    price: { min: null, max: null },
    cursor: null,
  } as const;

  it('filter, sort, page and count what a collection holds', async () => {
    const storefront = sampleStorefront();
    const all = await storefront.collections.listing(SAMPLE.collection.id, NOTHING, {
      facets: true,
    });
    const cheap = await storefront.collections.listing(
      SAMPLE.collection.id,
      { ...NOTHING, sort: '-price', price: { min: 1_000, max: 7_000 }, available: true },
      { limit: 1 },
    );
    const sized = await storefront.collections.listing(SAMPLE.collection.id, {
      ...NOTHING,
      options: [{ name: 'size', values: ['L'] }],
      vendors: ['Lamp Works'],
      tags: ['paper'],
      productTypes: ['Lantern'],
    });

    expect(all?.products).toHaveLength(SAMPLE.products.length);
    expect(all?.facets?.options.map(({ name }) => name)).toEqual(['Size', 'Color']);
    expect(all?.facets?.price?.min.amount).toBeLessThan(all?.facets?.price?.max.amount ?? 0);
    expect(cheap?.products.map(({ handle }) => handle)).toEqual(['linen-throw']);
    expect(cheap?.nextCursor).toBe('1');
    expect(sized?.products.map(({ handle }) => handle)).toEqual(['paper-lantern']);
    expect(await storefront.collections.listing('col_unknown', NOTHING)).toBeNull();
  });

  it('search titles, vendors, types and tags, every word', async () => {
    const storefront = sampleStorefront();

    const found = await storefront.search.products('paper LIGHTING', { ...NOTHING, sort: 'title' });
    const none = await storefront.search.products('nothing here', NOTHING, { facets: true });

    expect(found).toMatchObject({ status: 'found', total: 1 });
    expect(none).toMatchObject({ status: 'found', total: 0, products: [] });
    expect(none.status === 'found' ? none.facets?.price : undefined).toBeNull();
  });
});

describe('sample documents', () => {
  it('configure a section as its preset does, filled with sample references and text', () => {
    const document = sampleDocument(theme.manifest, 'hero', 0, { fill: true });
    expect(validateTemplate(document, theme.manifest, { key: 'index' }).ok).toBe(true);
    const [hero] = resolveTemplate(document, theme.manifest, sampleReferences()).sections;
    expect(hero?.settings.height).toBe(70);
    expect(hero?.settings.image).toMatchObject({ id: SAMPLE.images.wide.id });
    expect(hero?.blocks.map(({ type }) => type)).toEqual(['heading', 'button']);
    // The preset's own text stays; what it leaves empty is filled.
    expect(hero?.blocks[0]?.settings.text).toBe('Welcome');
    expect(hero?.blocks[1]?.settings).toMatchObject({
      label: 'Shop now',
      link: { href: '/collections/lighting' },
    });
  });

  it('fill every kind of reference and text the sample store has', () => {
    const document = sampleDocument(theme.manifest, 'rich-text', 0, { fill: true });
    expect(document.sections['rich-text']?.settings).toMatchObject({
      product: SAMPLE.ids.lantern,
      page: SAMPLE.ids.page,
      note: 'Free shipping on orders over $50',
    });
    const header = sampleDocument(theme.manifest, 'header', 0, { fill: true });
    expect(header.sections.header?.settings).toMatchObject({ menu: SAMPLE.ids.menu });
    // A setting with a default keeps it.
    const featured = sampleDocument(theme.manifest, 'featured-collection', 0, { fill: true });
    expect(featured.sections['featured-collection']?.settings).toEqual({
      collection: SAMPLE.ids.lighting,
    });
  });

  it('leave them empty without fill, and refuse a section the theme lacks', () => {
    expect(
      sampleDocument(theme.manifest, 'hero', 0, { fill: false }).sections.hero?.settings,
    ).toEqual({ height: 70 });
    expect(() => sampleDocument(theme.manifest, 'nothing', 0, { fill: true })).toThrow('nothing');
  });

  it('fill a whole document, its blocks included, and keep what it stores', () => {
    const document = withSampleSettings(theme.manifest, {
      schemaVersion: 1,
      sections: {
        a: {
          type: 'hero',
          settings: { height: 50 },
          blocks: { x: { type: 'button', settings: { label: 'Go' } } },
          blockOrder: ['x'],
        },
        b: { type: 'featured-collection' },
      },
      order: ['a', 'b'],
    });
    expect(document.sections.a?.settings).toMatchObject({
      height: 50,
      image: { mediaId: SAMPLE.images.wide.id },
    });
    expect(document.sections.a?.blocks?.x?.settings).toMatchObject({
      label: 'Go',
      link: { type: 'collection' },
    });
    expect(document.sections.b).toEqual({
      type: 'featured-collection',
      settings: { collection: SAMPLE.ids.lighting },
    });
    expect(document.order).toEqual(['a', 'b']);
  });

  it('route a template to the sample resource it shows', () => {
    expect(sampleRoute('product')).toMatchObject({
      path: '/products/paper-lantern',
      resource: { type: 'product', id: SAMPLE.ids.lantern },
    });
    expect(sampleRoute('collection').path).toBe('/collections/lighting');
    expect(sampleRoute('page').path).toBe('/pages/about');
    expect(sampleRoute('index')).toEqual({
      templateKey: 'index',
      path: '/',
      resource: null,
      searchParams: {},
      query: {},
    });
    expect(sampleRoute('search').searchParams).toEqual({ q: 'lantern' });
    expect(sampleRoute('group.header').path).toBe('/group.header');
  });
});

describe('the sample store of clothing (P5-WP10)', () => {
  const store = fashionSample('en-US');

  it('holds what the Storefront API could answer, in English and Persian', () => {
    const persian = fashionSample('fa-IR');
    for (const { products, collections, menus, pages, articles } of [store, persian]) {
      for (const [operation, items] of [
        ['getStorefrontProduct', products],
        ['getStorefrontCollection', collections],
        ['getStorefrontMenu', menus],
        ['getStorefrontPage', pages],
        ['getStorefrontArticle', articles],
      ] as const) {
        for (const item of items) {
          expect(answer(operation)?.safeParse(item).error, `${operation} ${item.handle}`).toBe(
            undefined,
          );
        }
      }
    }
    expect(persian.products.map(({ handle }) => handle)).toEqual(
      store.products.map(({ handle }) => handle),
    );
    expect(persian.products[0]?.title).toMatch(/\p{Script=Arabic}/u);
    // A language it does not speak reads English.
    expect(fashionSample('de')).toBe(store);
  });

  it('names every product, variant and image apart', () => {
    const ids = store.products.flatMap(({ id, variants }) => [id, ...variants.map((v) => v.id)]);
    expect(new Set(ids).size).toBe(ids.length);
    const images = store.products.flatMap((product) => product.images.map(({ id }) => id));
    expect(new Set(images).size).toBe(images.length);
  });

  it('answers a theme’s lists, routes and documents in place of the first sample store', async () => {
    const storefront = sampleStorefront(store);
    const route = sampleRoute('product', store);
    expect(route.path).toBe('/products/silk-slip-dress');
    const product = await storefront.products.get({ id: route.resource?.id ?? '' });
    expect((await storefront.products.reviews(product?.id ?? '')).reviews).toHaveLength(3);
    const [card] = await storefront.products.list([product?.id ?? '']);
    expect(card?.secondImage?.id).toBe(product?.images[1]?.id);
    expect(card?.variants).toHaveLength(15);
    const search = sampleRoute('search', store).searchParams.q ?? '';
    const found = await storefront.search.products(search, {
      sort: null,
      available: null,
      vendors: [],
      productTypes: [],
      tags: [],
      options: [],
      price: { min: null, max: null },
      cursor: null,
    });
    expect(found).toMatchObject({ status: 'found', total: 1 });

    const document = sampleDocument(theme.manifest, 'hero', 0, { fill: true, store });
    expect(validateTemplate(document, theme.manifest, { key: 'index' }).ok).toBe(true);
    const [hero] = resolveTemplate(document, theme.manifest, sampleReferences(store)).sections;
    expect(hero?.settings.image).toMatchObject({ id: store.fill.images[0]?.id });
    expect(hero?.blocks[1]?.settings).toMatchObject({ link: { href: '/collections/new-in' } });
  });
});

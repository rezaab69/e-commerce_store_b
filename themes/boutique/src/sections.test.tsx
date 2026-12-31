// What the theme's own sections decide: from what a merchant left out, from what a product has, and from
// the settings that hold for the whole theme.
import { configureEnglish, renderSection } from '@sb/theme-base/testing';
import type { RichTextHtml, StorefrontClient, StorefrontProduct } from '@sb/theme-sdk';
import { fashionSample, sampleRoute, sampleStorefront } from '@sb/theme-sdk/runtime';
import { beforeEach, describe, expect, it } from 'vitest';

import { en } from '../locales.ts';
import { chartOf, factsOf } from './components/facts.ts';
import { collectionHandle } from './sections/header.tsx';
import { theme } from './theme.tsx';

const store = fashionSample('en');
const [dress] = store.products as [StorefrontProduct, ...StorefrontProduct[]];
const field = (key: string, type: string, value: string | number | boolean) =>
  ({ key, name: key, type, value, image: null }) as StorefrontProduct['metafields'][number];

const speak = (settings: Record<string, unknown> = {}, customerAccounts = false) => {
  configureEnglish(
    {
      settings: { wishlist: true, quickAdd: true, ...settings },
      store: { name: store.name, customerAccounts, policies: [], appBlocks: [] },
    },
    en,
  );
};
const page = async (section: object, client: StorefrontClient = sampleStorefront(store)) => {
  const holder = document.createElement('div');
  holder.innerHTML = await renderSection(section as never, {
    theme,
    storefront: client,
    at: sampleRoute('product', store),
  });
  return holder;
};
const withProduct = (changes: Partial<StorefrontProduct>): StorefrontClient => {
  const client = sampleStorefront(store);
  return {
    ...client,
    products: { ...client.products, get: () => Promise.resolve({ ...dress, ...changes }) },
  };
};
const blocks = (all: Record<string, object>) => ({ blocks: all, blockOrder: Object.keys(all) });
const texts = (holder: Element, selector: string) =>
  [...holder.querySelectorAll(selector)].map(({ textContent }) => textContent);

beforeEach(() => {
  speak();
});

describe('collectionHandle', () => {
  it.each([
    ['/collections/coats', 'coats'],
    ['/collections/%D9%BE%D8%A7%D9%84%D8%AA%D9%88?sort=new', 'پالتو'],
    ['/collections/%E0%A4%A', null],
    ['/collections', null],
    ['/products/coat', null],
    ['https://elsewhere.example/collections/coats', null],
  ])('reads %s', (href, handle) => {
    expect(collectionHandle(href)).toBe(handle);
  });
});

describe('the header', () => {
  it('unfolds an entry that has entries, with the picture of its collection', async () => {
    const holder = await page({ type: 'header', settings: {} });
    const [panel] = holder.querySelectorAll('.mega details');
    expect(panel?.querySelector('summary')?.textContent).toBe('Clothing');
    expect(texts(panel ?? holder, '.mega__links a')).toEqual([
      'Coats',
      'Tops',
      'Trousers',
      'Knitwear',
    ]);
    expect(panel?.querySelector('.mega__picture img')).not.toBeNull();
  });

  it('leaves out the pictures, the account and the wish list when the store does', async () => {
    speak({ wishlist: false });
    const without = await page({ type: 'header', settings: { showPictures: false } });
    expect(without.querySelector('.mega__picture')).toBeNull();
    expect(without.querySelector('.wishlist-link')).toBeNull();
    expect(without.querySelector('a[href="/account"]')).toBeNull();
    speak({}, true);
    const all = await page({ type: 'header', settings: {} });
    expect(all.querySelector('.wishlist-link')).not.toBeNull();
    // In the menu of a phone, and beside the cart where there is room.
    expect(all.querySelectorAll('a[href="/account"]')).toHaveLength(2);
  });
});

describe('the product page', () => {
  const main = (all: Record<string, object>, settings: object = {}) => ({
    type: 'product-main',
    settings,
    ...blocks(all),
  });

  it('shows colors as dots and sizes as words, and starts with one that can be bought', async () => {
    const holder = await page(main({ picker: { type: 'variant-picker' } }));
    const groups = [...holder.querySelectorAll('.picker__group')];
    expect(groups.map((group) => group.querySelectorAll('.swatch').length > 0)).toEqual([
      true,
      false,
    ]);
    expect(holder.querySelectorAll('.picker__chosen')).toHaveLength(2);
  });

  it('has a size guide when the page or the product has a chart that can be read', async () => {
    const picker = (settings: object) => main({ picker: { type: 'variant-picker', settings } });
    const guide = (holder: Element) => holder.querySelector('.product__guide button');
    expect(guide(await page(picker({})))).toBeNull();
    expect(guide(await page(picker({ sizeChart: 'only words' })))).toBeNull();
    expect(guide(await page(picker({ sizeChart: 'Size | Bust\nS | 84-87' })))?.textContent).toBe(
      'Size guide',
    );
    const own = withProduct({
      metafields: [field('size_chart', 'multiline_text', 'Size | Length\nS | 110')],
    });
    expect(guide(await page(picker({}), own))).not.toBeNull();
  });

  it('folds away what is known of the piece, and has no empty fold', async () => {
    const all = {
      description: { type: 'description' },
      facts: { type: 'facts' },
      perks: { type: 'perks' },
    };
    const holder = await page(main(all));
    expect(texts(holder, '.facts dt').length).toBeGreaterThan(0);
    expect(holder.querySelector('.perks')).toBeNull();
    const bare = await page(
      main(all),
      withProduct({ descriptionHtml: '' as unknown as RichTextHtml, metafields: [] }),
    );
    expect(bare.querySelectorAll('.product__info > *')).toHaveLength(0);
  });

  it('lists the promises that were written, a line each', async () => {
    const holder = await page(
      main({ perks: { type: 'perks', settings: { perks: 'Free returns\n\n Gift wrapping ' } } }),
    );
    expect(texts(holder, '.perks li')).toEqual(['Free returns', 'Gift wrapping']);
  });

  it('keeps the bar and the heart only where they are wanted', async () => {
    const buy = { buy: { type: 'buy-buttons' } };
    const both = await page(main(buy, { stickyBuy: true }));
    expect(both.querySelector('.sticky-buy')).not.toBeNull();
    expect(both.querySelector('.wish')).not.toBeNull();
    speak({ wishlist: false });
    const none = await page(main(buy, { stickyBuy: false }));
    expect(none.querySelector('.sticky-buy')).toBeNull();
    expect(none.querySelector('.wish')).toBeNull();
  });
});

describe('a row of pieces', () => {
  const rail = (collections: readonly string[]) => ({
    type: 'product-rail',
    settings: { collections },
  });

  it('has a tab for each collection, and none for a single one', async () => {
    const many = await page(rail([]));
    expect(many.querySelectorAll('[role="tab"]')).toHaveLength(3);
    expect(many.querySelectorAll('[role="tabpanel"]:not([hidden])')).toHaveLength(1);
    const one = await page(rail([store.collections[0]?.id ?? '']));
    expect(one.querySelector('[role="tab"]')).toBeNull();
    expect(one.querySelectorAll('.piece').length).toBeGreaterThan(0);
  });

  it('has a way to buy what can be bought, and leaves sold-out pieces without', async () => {
    const holder = await page(rail([store.collections[0]?.id ?? '']));
    const [soldOut] = holder.querySelectorAll('.piece[data-sold-out]');
    expect(soldOut).toBeDefined();
    expect(soldOut?.querySelector('.piece__add')).toBeNull();
    expect(
      holder.querySelectorAll('.piece:not([data-sold-out]) .piece__add').length,
    ).toBeGreaterThan(0);
    speak({ quickAdd: false });
    const without = await page(rail([store.collections[0]?.id ?? '']));
    expect(without.querySelector('.piece__add')).toBeNull();
  });
});

describe('the look', () => {
  const look = (all: Record<string, object>) => ({
    type: 'shop-the-look',
    settings: {},
    ...blocks(all),
  });
  const piece = (product: string | null) => ({ type: 'look-piece', settings: { product } });

  it('shows nothing without a picture and pieces', async () => {
    expect((await page(look({ one: piece(null) }))).innerHTML).toBe('');
  });

  it('lists each piece with a button named by what it shows', async () => {
    const holder = await page(look({ one: piece(dress.id) }));
    const button = holder.querySelector('.look__add');
    expect(button?.getAttribute('aria-label')).toBe(`Choose: ${dress.title}`);
    expect(button?.textContent).toBe('Choose');
  });
});

describe('the facts of a product', () => {
  it('are the fields a line of text can hold, in words', () => {
    expect(
      factsOf({
        metafields: [
          field('fabric', 'text', 'Silk'),
          field('lined', 'boolean', true),
          field('stretch', 'boolean', false),
          field('weight', 'number', 1200),
          field('made', 'date', '2026-03-01'),
          field('blank', 'text', '  '),
          field('link', 'url', 'https://example.com'),
          field('size_chart', 'multiline_text', 'Size | Bust\nS | 84-87'),
        ],
      }).map(({ key, text }) => [key, text]),
    ).toEqual([
      ['fabric', 'Silk'],
      ['lined', 'Yes'],
      ['stretch', 'No'],
      ['weight', '1,200'],
      ['made', expect.stringContaining('2026')],
    ]);
  });

  it("prefer a product's own chart to the page's, unless it cannot be read", () => {
    const shared = 'Size | Bust\nS | 84-87';
    const own = (value: string) => ({ metafields: [field('size_chart', 'multiline_text', value)] });
    expect(chartOf(own('Size | Length\nS | 110'), shared)?.columns).toEqual(['Length']);
    expect(chartOf(own('nothing'), shared)?.columns).toEqual(['Bust']);
    expect(chartOf({ metafields: [] }, null)).toBeNull();
  });
});

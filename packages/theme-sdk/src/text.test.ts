import { afterEach, describe, expect, it } from 'vitest';

import { configureRenderContext, type RenderContext } from './primitives/context.ts';
import { catalogKeys, checkCatalogs, translator } from './text.ts';

const EN = {
  product: { addToCart: 'Add to cart', count: '{count, plural, one {# item} other {# items}}' },
  general: { search: 'Search' },
} as const;

afterEach(() => {
  configureRenderContext(null);
});

describe('theme text', () => {
  it('translates a key through the request’s translator', () => {
    const calls: unknown[] = [];
    configureRenderContext(
      () =>
        ({
          text: (key: string, values?: object) => {
            calls.push([key, values]);
            return `«${key}»`;
          },
        }) as unknown as RenderContext,
    );
    const t = translator<typeof EN>();
    expect(t('product.addToCart')).toBe('«product.addToCart»');
    expect(t('product.count', { count: 2 })).toBe('«product.count»');
    expect(calls).toEqual([
      ['product.addToCart', undefined],
      ['product.count', { count: 2 }],
    ]);
  });

  it('lists a catalog’s keys as dotted paths', () => {
    expect(catalogKeys(EN)).toEqual(['product.addToCart', 'product.count', 'general.search']);
  });

  it('wants every catalog to have the default catalog’s keys, and the default to exist', () => {
    expect(checkCatalogs({ en: EN, de: EN }, 'en')).toEqual([]);
    expect(
      checkCatalogs(
        {
          en: EN,
          de: { product: { addToCart: 'In den Warenkorb' }, general: { search: 'Suche', x: 'y' } },
        },
        'en',
      ),
    ).toEqual([
      'locales.de: product.count is missing',
      'locales.de: general.x is not in the en catalog',
    ]);
    expect(checkCatalogs({ de: EN }, 'en')).toEqual(['defaultLocale: en has no catalog']);
    expect(checkCatalogs({ EN: EN }, 'EN')).toEqual([
      'locales.EN: a lowercase language code such as en',
    ]);
  });
});

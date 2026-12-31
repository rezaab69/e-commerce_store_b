import { describe, expect, it } from 'vitest';

import { loadDemo } from './demo.tsx';

const demo = (changes: object = {}) =>
  loadDemo({ theme: 'base', locale: 'en', style: 'default', template: 'index', ...changes });

describe('the demo of a theme (P5.8.4)', () => {
  it('shows a few pages of each theme in each of its looks', async () => {
    for (const theme of ['base', 'atelier', 'bazaar', 'boutique']) {
      const found = await demo({ theme, template: 'product' });
      expect(found?.playground.theme.name).toBe(theme);
      expect(found?.templateKey).toBe('product');
    }
    expect((await demo({ style: 'midnight' }))?.playground.settings.colorBackground).toBe(
      '#0f172a',
    );
  });

  it('shows a theme in the store it is made for, in the language of the page', async () => {
    const store = async (theme: string, locale: string) =>
      (await demo({ theme, locale }))?.playground.store;
    expect((await store('base', 'fa'))?.name).toBe('Lamp Works');
    const clothes = await store('boutique', 'en');
    expect(clothes?.name).toBe('Rosalind');
    expect((await store('boutique', 'fa'))?.name).toBe('رزالین');
    expect(clothes?.products.every(({ options }) => options.length <= 3)).toBe(true);
  });

  it('shows nothing else', async () => {
    for (const other of [
      { theme: 'unknown' },
      { locale: 'ar-XB' },
      { style: 'none' },
      { template: 'cart' },
      { template: 'group.header' },
    ]) {
      expect(await demo(other)).toBeNull();
    }
  });
});

// What the Bazaar's own sections show with and without what a merchant may leave out.
import { configureEnglish, renderSection } from '@sb/theme-base/testing';
import { beforeAll, describe, expect, it } from 'vitest';

import { en } from '../locales.ts';
import { theme } from './theme.tsx';

beforeAll(() => {
  configureEnglish({}, en);
});

const render = (section: object): Promise<string> => renderSection(section as never, { theme });
const tile = (settings: object): object => ({
  type: 'promo-grid',
  settings: {},
  blocks: { a: { type: 'tile', settings } },
  blockOrder: ['a'],
});

describe('the category strip', () => {
  it('shows the first collections while none is picked, and names itself without a heading', async () => {
    const markup = await render({ type: 'category-strip', settings: {} });
    expect(markup).toContain('aria-label="Categories"');
    expect(markup).not.toContain('<h2');
    expect(markup).toContain('/collections/');
  });

  it('shows the picked ones under its heading', async () => {
    const markup = await render({
      type: 'category-strip',
      settings: { heading: 'Shop by room', collections: [] },
    });
    expect(markup).toContain('aria-label="Shop by room"');
    expect(markup).toContain('Shop by room</h2>');
  });
});

describe('the header', () => {
  it('has its search open, and leaves it out when the merchant does', async () => {
    expect(await render({ type: 'header', settings: {} })).toContain('header__find');
    const without = await render({
      type: 'header',
      settings: { showSearch: false, sticky: false },
    });
    expect(without).not.toContain('header__find');
    expect(without).not.toContain('data-sticky');
  });
});

describe('the offers', () => {
  it('welcomes with the store’s name in the first tile without words', async () => {
    const markup = await render(tile({}));
    expect(markup).toContain('Lamp Works');
    expect(markup).not.toContain('promo-grid__link');
  });

  it('lead where a tile says, over its width', async () => {
    const markup = await render(
      tile({
        heading: 'Winter sale',
        text: 'Up to half off',
        link: { type: 'collections' },
        wide: true,
      }),
    );
    expect(markup).toContain('promo-grid__link');
    expect(markup).toContain('data-wide');
    expect(markup).toContain('data-scheme="accent"');
    expect(markup).toContain('Up to half off');
  });

  it('are not there without a tile', async () => {
    expect(await render({ type: 'promo-grid', settings: {}, blocks: {}, blockOrder: [] })).toBe('');
  });
});

describe('the service bar', () => {
  const bar = (blocks: Record<string, object>): object => ({
    type: 'service-bar',
    settings: {},
    blocks: Object.fromEntries(
      Object.entries(blocks).map(([id, settings]) => [id, { type: 'service', settings }]),
    ),
    blockOrder: Object.keys(blocks),
  });

  it('shows what each service has, and none that has no words', async () => {
    const markup = await render(bar({ a: { heading: 'Returns' }, b: { text: 'By chat' }, c: {} }));
    expect(markup).toContain('Returns');
    expect(markup).toContain('By chat');
    expect(markup.match(/<li/g)).toHaveLength(2);
  });

  it('is not there while no service has words', async () => {
    expect(await render(bar({ a: {} }))).toBe('');
  });
});

import { checkThemePackage } from '@sb/theme-sdk/document';
import { configureRenderContext, trustedHtml } from '@sb/theme-sdk/runtime';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { BASE_THEME } from '../package.ts';
import { theme } from './theme.tsx';

beforeAll(() => {
  configureRenderContext(() => ({
    locale: 'en-US',
    direction: 'ltr',
    // The sections here format nothing.
    formatters: {} as never,
    mode: 'live',
    previewToken: null,
    labels: { salePrice: 'Sale price', regularPrice: 'Regular price' },
  }));
});
afterAll(() => {
  configureRenderContext(null);
});

function render(type: string, settings: object): string {
  const Component = theme.sections[type]?.Component as (props: object) => ReactNode;
  return renderToStaticMarkup(
    Component({ section: { id: 's', type }, settings, blocks: [], data: null }),
  );
}

describe('the base theme', () => {
  it('ships its current manifest and a valid default for every template', () => {
    expect(BASE_THEME.manifest).toEqual(theme.manifest);
    expect(checkThemePackage(BASE_THEME)).toEqual({ ok: true, value: undefined });
  });

  it('renders its header, footer and rich text', () => {
    const logo = {
      id: 'med_1',
      url: 'https://img.example/logo.png',
      width: 400,
      height: 100,
      alt: 'Lamps',
      focalPoint: null,
      sizes: [{ width: 400, url: 'https://img.example/logo.png' }],
    };
    expect(render('header', { logo, logoWidth: 120, sticky: true })).toContain('alt="Lamps"');
    expect(render('header', { logo: null, logoWidth: 120, sticky: false })).toBe(
      '<header></header>',
    );
    expect(render('footer', { text: 'Since 1999' })).toBe('<footer><p>Since 1999</p></footer>');
    expect(render('footer', { text: null })).toBe('<footer></footer>');
    expect(
      render('rich-text', {
        heading: 'Hello',
        body: trustedHtml('<p>World</p>'),
        alignment: 'center',
      }),
    ).toBe('<section data-alignment="center"><h2>Hello</h2><div><p>World</p></div></section>');
    expect(render('rich-text', { heading: null, body: null, alignment: 'start' })).toBe(
      '<section data-alignment="start"></section>',
    );
  });
});

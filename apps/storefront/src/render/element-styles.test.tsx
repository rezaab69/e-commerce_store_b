import type { StorefrontImage } from '@sb/theme-sdk';
import type { ResolvedSection, ResolvedTemplate } from '@sb/theme-sdk/document';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ElementStyles, isStyled, pageStyles, StyleDefinitions } from './element-styles.tsx';

const IMAGE: StorefrontImage = {
  id: 'media_1',
  url: 'https://img.example/a.jpg',
  width: 10,
  height: 10,
  alt: '',
  focalPoint: null,
  placeholder: null,
  sizes: [],
};
const PLAIN: ResolvedSection = { id: 'text', type: 'text', settings: {}, blocks: [] };
const HERO: ResolvedSection = {
  id: 'hero',
  type: 'hero',
  settings: {},
  style: {
    rules: {
      base: { fontFamily: 'lora', backgroundImage: { mediaId: 'media_1' } },
      animation: { name: 'fade' },
    },
    images: [IMAGE],
  },
  blocks: [
    { id: 'plain', type: 'heading', settings: {} },
    {
      id: 'title',
      type: 'heading',
      settings: {},
      style: {
        rules: { base: { gap: '1px' }, parts: { text: { base: { gap: '2px' } } } },
        images: [],
      },
    },
  ],
};
const template = (...sections: ResolvedSection[]): ResolvedTemplate => ({ sections, skipped: [] });

describe('the styles of a page’s elements (ADR-031)', () => {
  it('are written per element, in the frame of the section', () => {
    expect([isStyled(HERO), isStyled(PLAIN)]).toEqual([true, false]);
    const html = renderToStaticMarkup(<ElementStyles section={HERO} templateKey="index" />);
    expect(html.match(/<style/g)).toHaveLength(2);
    expect(html).toContain('data-sb-css=""');
    expect(html).toContain('data-sb-css="title"');
    expect(html).toContain('[data-sb-style="p-hero"]');
    expect(renderToStaticMarkup(<ElementStyles section={PLAIN} templateKey="index" />)).toBe('');
  });

  it('tell the page what they need of it', () => {
    const styles = pageStyles(
      [
        ['group.header', null],
        ['index', template(HERO, PLAIN)],
      ],
      'arabic',
      ['vazirmatn'],
    );
    // Lora draws no Arabic: its companion comes with it.
    expect(styles.fonts).toEqual(['lora', 'noto-naskh-arabic']);
    expect(styles.definitions).toContain('--sb-face-lora:"lora", "noto-naskh-arabic"');
    expect(styles.definitions).toContain('--sb-media-media_1:url("https://img.example/a.jpg")');
    expect(styles.marksSettings).toBe(true);
    expect(styles.entering).toHaveLength(1);
  });

  it('cost a page without any nothing', () => {
    expect(pageStyles([['index', template(PLAIN)]], 'latin', [])).toEqual({
      fonts: [],
      definitions: '',
      marksSettings: false,
      entering: [],
    });
    expect(renderToStaticMarkup(<StyleDefinitions css="" />)).toBe('');
    expect(renderToStaticMarkup(<StyleDefinitions css=":root{}" />)).toContain(':root{}');
  });
});

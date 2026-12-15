import { describe, expect, it } from 'vitest';

import { defineSection, defineTheme, ThemeDefinitionError } from './define.ts';
import { css } from './styles.ts';

const section = (type: string, styles?: string) =>
  defineSection({
    type,
    name: type,
    ...(styles === undefined ? {} : { styles }),
    Component: () => null,
  });

describe('defineTheme', () => {
  it('joins the theme’s styles and then its sections’, in order, without empty parts', () => {
    const theme = defineTheme({
      name: 'styled',
      version: '1.0.0',
      styles: ':root{color:red}',
      sections: [section('a', '.a{color:blue}'), section('b'), section('c', ' ')],
    });
    expect(theme.styles).toBe(':root{color:red}\n.a{color:blue}');
    expect(defineTheme({ name: 'plain', version: '1.0.0', sections: [section('a')] }).styles).toBe(
      '',
    );
  });

  it('writes CSS as given, escapes included, with the theme’s constants', () => {
    const width = 40;
    const written = css`
      .a {
        content: '\2014';
        inline-size: ${width}rem;
      }
    `;
    // The escape reaches the browser, not JavaScript.
    expect(written).toContain(String.raw`content: '\2014';`);
    expect(written).toContain('inline-size: 40rem;');
  });

  it('keeps its catalogs, and English is the default language', () => {
    const en = { a: { b: 'B' } };
    const theme = defineTheme({
      name: 't',
      version: '1.0.0',
      sections: [section('a')],
      locales: { en },
    });
    expect(theme.locales).toEqual({ en });
    expect(theme.defaultLocale).toBe('en');
    const bare = defineTheme({ name: 't', version: '1.0.0', sections: [section('a')] });
    expect(bare.locales).toEqual({});
  });

  it('refuses catalogs that do not match, with the manifest’s problems', () => {
    const define = () =>
      defineTheme({
        name: 'Bad',
        version: '1.0.0',
        sections: [section('a')],
        locales: { en: { a: 'A' }, de: {} },
      });
    expect(define).toThrow(ThemeDefinitionError);
    try {
      define();
    } catch (error) {
      expect((error as ThemeDefinitionError).problems).toEqual([
        'name: lowercase words joined by hyphens',
        'locales.de: a is missing',
      ]);
    }
  });
});

import { parse } from '@formatjs/icu-messageformat-parser';
import { createTranslator } from 'use-intl/core';
import { describe, expect, it } from 'vitest';

import { isPseudoLocale, PSEUDO_LOCALES, pseudoLocalize, pseudoLocalizeMessage } from './pseudo.ts';

const RLO = '‮';
const PDF = '‬';

function format(locale: string, message: string, values?: Record<string, string | number>): string {
  return createTranslator({ locale, messages: { message } })('message', values);
}

describe('pseudoLocalizeMessage, en-XA', () => {
  it('accents letters, brackets the message and lengthens it by about 40%', () => {
    const result = pseudoLocalizeMessage('Save product', 'en-XA');
    expect(result).toMatch(/^\[Šáṽé þŕöðûçţ~+\]$/);
    const padding = result.length - '[Save product]'.length;
    expect(padding).toBe(Math.ceil('Save product'.length * 0.4));
  });

  it('keeps arguments, plurals, selects and tags working', () => {
    const source =
      'Hello {name}, <b>you</b> have {count, plural, one {# order} other {# orders}} ' +
      'from {gender, select, female {her} male {his} other {their}} store.';
    const result = pseudoLocalizeMessage(source, 'en-XA');
    const formatted = createTranslator({ locale: 'en-XA', messages: { message: result } }).markup(
      'message',
      {
        name: 'Ada',
        count: 2,
        gender: 'other',
        b: (chunks) => `<b>${chunks}</b>`,
      },
    );
    expect(formatted).toContain('Ada');
    expect(formatted).toContain('2 öŕðéŕš');
    expect(formatted).toContain('<b>ýöû</b>');
    expect(formatted).toContain('ţĥéîŕ');
    expect(formatted).not.toContain('{');
  });

  it('keeps apostrophes and escaped braces literal', () => {
    const result = pseudoLocalizeMessage("The store's code is '{'code'}'.", 'en-XA');
    expect(format('en-XA', result)).toMatch(/^\[Ţĥé šţöŕé'š çöðé îš \{çöðé\}\.~+\]$/);
  });

  it('leaves a message without text unchanged except for the brackets', () => {
    expect(pseudoLocalizeMessage('{count}', 'en-XA')).toBe('[{count}]');
  });
});

describe('pseudoLocalizeMessage, ar-XB', () => {
  it('wraps every word in a right-to-left override and keeps arguments', () => {
    const result = pseudoLocalizeMessage('Version {version} ready', 'ar-XB');
    expect(format('ar-XB', result, { version: '1.2.3' })).toBe(
      `${RLO}Version${PDF} 1.2.3 ${RLO}ready${PDF}`,
    );
  });
});

describe('pseudoLocalize', () => {
  const catalog = {
    shell: {
      title: 'Home',
      nested: { action: 'Save {count, plural, one {# item} other {# items}}' },
    },
    empty: {},
  };

  it('transforms every message and keeps the structure', () => {
    const result = pseudoLocalize(catalog, 'en-XA');
    expect(Object.keys(result)).toEqual(['shell', 'empty']);
    expect(result.shell.title).toBe(pseudoLocalizeMessage('Home', 'en-XA'));
    expect(result.shell.nested.action).toBe(
      pseudoLocalizeMessage(catalog.shell.nested.action, 'en-XA'),
    );
    expect(result.empty).toEqual({});
  });

  it('returns valid ICU messages', () => {
    for (const locale of PSEUDO_LOCALES) {
      const result = pseudoLocalize(catalog, locale);
      expect(() => parse(result.shell.nested.action, { requiresOtherClause: true })).not.toThrow();
    }
  });

  it('does not change its input', () => {
    pseudoLocalize(catalog, 'ar-XB');
    expect(catalog.shell.title).toBe('Home');
  });
});

describe('isPseudoLocale', () => {
  it('recognizes exactly the pseudo-locales', () => {
    expect(isPseudoLocale('en-XA')).toBe(true);
    expect(isPseudoLocale('ar-XB')).toBe(true);
    expect(isPseudoLocale('en')).toBe(false);
    expect(isPseudoLocale('ar')).toBe(false);
  });
});

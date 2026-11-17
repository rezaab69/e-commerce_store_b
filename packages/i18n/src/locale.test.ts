import { describe, expect, it } from 'vitest';

import { canonicalLocale, languageName, textDirection } from './locale.ts';

describe('canonicalLocale', () => {
  it('returns the canonical form of a well-formed tag', () => {
    expect(canonicalLocale('en-gb')).toBe('en-GB');
    expect(canonicalLocale('AR')).toBe('ar');
    expect(canonicalLocale('zh-hant-tw')).toBe('zh-Hant-TW');
  });

  it('returns null for anything else', () => {
    expect(canonicalLocale('')).toBeNull();
    expect(canonicalLocale('not a locale')).toBeNull();
    expect(canonicalLocale('en_US')).toBeNull();
  });
});

describe('textDirection', () => {
  it('is rtl for languages written in right-to-left scripts', () => {
    for (const locale of ['ar', 'ar-EG', 'fa', 'he', 'ur', 'ckb', 'ps', 'dv', 'az-Arab', 'ar-XB']) {
      expect(textDirection(locale), locale).toBe('rtl');
    }
  });

  it('is ltr otherwise, including languages that can be written in several scripts', () => {
    for (const locale of ['en', 'en-XA', 'de-DE', 'zh-Hant', 'ja', 'az', 'tr', 'sr-Cyrl']) {
      expect(textDirection(locale), locale).toBe('ltr');
    }
  });

  it('throws for a malformed tag', () => {
    expect(() => textDirection('not a locale')).toThrow(RangeError);
  });
});

describe('languageName', () => {
  it('names a language in its own language by default', () => {
    expect(languageName('en')).toBe('English');
    expect(languageName('de')).toBe('Deutsch');
  });

  it('names a language in another language', () => {
    expect(languageName('de', 'en')).toBe('German');
  });

  it('names the pseudo-locales', () => {
    expect(languageName('en-XA', 'en')).toMatch(/^English \(.+\)$/);
    expect(languageName('ar-XB', 'en')).toMatch(/^Arabic \(.+\)$/);
  });
});

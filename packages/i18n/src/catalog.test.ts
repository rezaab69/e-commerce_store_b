import { parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';

import { supportedLocale } from './catalog.ts';
import { MESSAGES } from './messages.ts';

type Tree = Readonly<{ [key: string]: string | Tree }>;

function entries(tree: Tree, prefix = ''): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix === '' ? key : `${prefix}.${key}`;
    return typeof value === 'string' ? [[path, value]] : entries(value, path);
  });
}

describe('message catalogs', () => {
  const source = entries(MESSAGES.en);

  it('has messages', () => {
    expect(source.length).toBeGreaterThan(0);
  });

  it.each(source)('%s is a valid ICU message with an "other" case', (_path, message) => {
    expect(message.trim()).not.toBe('');
    expect(() => parse(message, { requiresOtherClause: true })).not.toThrow();
  });

  it('uses camelCase keys', () => {
    for (const [path] of source) {
      for (const key of path.split('.')) expect(key, path).toMatch(/^[a-z][A-Za-z0-9]*$/);
    }
  });
});

it('finds the catalog for a locale by its language', () => {
  expect(supportedLocale('fa-IR')).toBe('fa');
  expect(supportedLocale('FA')).toBe('fa');
  expect(supportedLocale('de-DE')).toBe('en');
  expect(supportedLocale(null)).toBe('en');
});

import { parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';

import { MESSAGES, SUPPORTED_LOCALES } from './catalog.ts';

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

  it('has the same keys in every supported locale', () => {
    const keys = source.map(([path]) => path);
    for (const locale of SUPPORTED_LOCALES) {
      expect(entries(MESSAGES[locale]).map(([path]) => path)).toEqual(keys);
    }
  });
});

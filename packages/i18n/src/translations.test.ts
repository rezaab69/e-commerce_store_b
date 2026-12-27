import { describe, expect, it } from 'vitest';

import { MESSAGES } from './messages.ts';
import { differencesOf } from './translations.ts';

const source = {
  greeting: 'Hello {name}',
  cart: { items: '{count, plural, one {# item} other {# items}}', terms: 'See <link>terms</link>' },
};

describe('differencesOf', () => {
  it('finds nothing in a complete translation, however it says it', () => {
    const translated = {
      greeting: 'سلام {name}',
      cart: { items: '{count} کالا', terms: '<link>شرایط</link> را ببینید' },
    };
    expect(differencesOf(source, translated, 'fa')).toEqual([]);
  });

  it('finds what is missing, left over, empty, or has other arguments', () => {
    const translated = {
      greeting: 'سلام {nam}',
      cart: { items: ' ', terms: 'شرایط' },
      old: 'x',
    };
    expect(differencesOf(source, translated, 'fa')).toEqual([
      'fa: greeting has the arguments [nam], not [name]',
      'fa: cart.items is missing',
      'fa: cart.terms has the arguments [], not [<link>]',
      'fa: old is not in the source',
    ]);
  });

  it('finds a message that is not one', () => {
    expect(differencesOf({ a: '{n}' }, { a: '{n' }, 'fa')[0]).toContain('fa: a is not a valid');
  });
});

it('the shared catalog is complete in every language', () => {
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    expect(differencesOf(MESSAGES.en, messages, locale), locale).toEqual([]);
  }
});

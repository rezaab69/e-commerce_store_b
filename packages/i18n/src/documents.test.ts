import { parse } from '@formatjs/icu-messageformat-parser';
import { describe, expect, it } from 'vitest';

import { DOCUMENT_LANGUAGES, documentMessages } from './documents.ts';

describe('the words of printed documents (ORD-006)', () => {
  it('are in the language of the locale, or in English', () => {
    expect(documentMessages('fa-IR').invoice).toBe('فاکتور فروش');
    expect(documentMessages('en-GB').invoice).toBe('Invoice');
    expect(documentMessages('de').invoice).toBe('Invoice');
  });

  it.each(DOCUMENT_LANGUAGES)('have every message in %s, each a valid ICU message', (language) => {
    const messages = documentMessages(language);
    expect(Object.keys(messages)).toEqual(Object.keys(documentMessages('en')));
    for (const message of Object.values(messages)) {
      expect(message.trim()).not.toBe('');
      expect(() => parse(message, { requiresOtherClause: true })).not.toThrow();
    }
  });
});

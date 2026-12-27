import { differencesOf } from '@sb/i18n/translations';
import { expect, it } from 'vitest';

import { MESSAGES } from './i18n.ts';

it('says everything in each language, with the same arguments', () => {
  for (const [locale, messages] of Object.entries(MESSAGES)) {
    expect(differencesOf(MESSAGES.en, messages, locale), locale).toEqual([]);
  }
});

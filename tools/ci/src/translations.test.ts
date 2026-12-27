import { expect, it } from 'vitest';

import { outdatedTranslations } from './translations.ts';

const before = {
  source: { shell: { save: 'Save', open: 'Open', stores: ['One', 'Two'] } },
  translated: { shell: { save: 'ذخیره', open: 'باز کردن', stores: ['یک', 'دو'] } },
};

it('names the texts that changed in English alone', () => {
  const after = {
    source: { shell: { save: 'Save changes', open: 'Open it', stores: ['One', 'Both'] } },
    translated: { shell: { save: 'ذخیره', open: 'بازش کنید', stores: ['یک', 'دو'] } },
  };
  expect(outdatedTranslations(before, after)).toEqual(['shell.save', 'shell.stores.1']);
});

it('says nothing about a text that is new, gone or has no translation yet', () => {
  const after = {
    source: { shell: { save: 'Save', stores: ['One', 'Two'], close: 'Close' } },
    translated: { shell: { save: 'ذخیره', stores: ['یک', 'دو'] } },
  };
  expect(outdatedTranslations(before, after)).toEqual([]);
  expect(outdatedTranslations({ source: before.source, translated: null }, after)).toEqual([]);
});

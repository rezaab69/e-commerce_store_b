import { describe, expect, it } from 'vitest';

import { changesOf, type Metafield, valuesOf } from './metafield-form.ts';

const field = (
  key: string,
  type: Metafield['definition']['type'],
  value: Metafield['value'],
  choices: string[] = [],
): Metafield => ({
  definition: {
    id: `mfd_${key}`,
    ownerType: 'product',
    key,
    type,
    name: key,
    description: '',
    rules: { min: null, max: null, choices },
    isVisible: true,
    version: 1,
  },
  value,
});

const FIELDS = [
  field('care', 'text', 'Dust it'),
  field('watts', 'number', 2.5),
  field('gift', 'boolean', null),
  field('wood', 'text', null, ['Oak', 'Pine']),
];

describe('the values of a record’s own fields (CAT-010)', () => {
  it('are shown in the admin’s language, and only changes are sent', () => {
    const values = valuesOf(FIELDS, 'de');
    expect(values).toEqual({ care: 'Dust it', watts: '2,5', gift: ' ', wood: ' ' });
    expect(changesOf(FIELDS, values, 'de')).toEqual({ ok: true, values: {} });
    const changed = { care: ' ', watts: '-3,25', gift: 'no', wood: 'Oak' };
    expect(changesOf(FIELDS, changed, 'de')).toEqual({
      ok: true,
      values: { care: null, watts: -3.25, gift: false, wood: 'Oak' },
    });
  });

  it('are not sent with a number nobody can read', () => {
    const values = { ...valuesOf(FIELDS, 'en'), watts: 'nine', care: 'Other' };
    expect(changesOf(FIELDS, values, 'en')).toEqual({ ok: false, keys: ['watts'] });
  });
});

import { describe, expect, it } from 'vitest';

import { structureKey } from './structure.ts';

describe('the structure without its settings', () => {
  it('stays the same while settings change, and changes with everything else', () => {
    const document = (settings: object, more: object = {}) => ({
      sections: {
        // Identifiers are the merchant's documents' own: this one is no member to leave out.
        settings: {
          type: 'hero',
          settings,
          blocks: { a: { type: 'slide', settings } },
          blockOrder: ['a'],
          ...more,
        },
      },
      order: ['settings'],
    });
    const key = structureKey(document({ heading: 'Hi' }));
    expect(structureKey(document({ heading: 'Hi there' }))).toBe(key);
    expect(structureKey(document({}, { disabled: true }))).not.toBe(key);
    expect(JSON.parse(key ?? 'null')).toMatchObject({
      sections: { settings: { type: 'hero', blocks: { a: { type: 'slide' } }, blockOrder: ['a'] } },
    });
    expect(structureKey({ sections: [] })).toBeNull();
    expect(structureKey('text')).toBeNull();
  });
});

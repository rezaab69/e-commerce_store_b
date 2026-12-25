// P6-WP8 Verify: a value is held to the type and the rules of its field.
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  checkMetafield,
  definitionIssues,
  type MetafieldDefinition,
  type MetafieldType,
  type MetafieldValue,
} from './metafields.ts';

const NO_RULES = { min: null, max: null, choices: [] };

const field = (
  type: MetafieldType,
  changes: Partial<MetafieldDefinition> = {},
): MetafieldDefinition => ({
  id: '01948ad3-7a4b-7c6e-9a1b-000000000001' as Uuid,
  ownerType: 'product',
  key: 'field',
  type,
  name: 'Field',
  description: '',
  rules: NO_RULES,
  isVisible: true,
  version: 1,
  ...changes,
});

const check = (definition: MetafieldDefinition, value: MetafieldValue) => {
  const checked = checkMetafield(definition, value, (html) =>
    html.replaceAll(/<script.*?<\/script>/g, ''),
  );
  return checked.ok ? checked.value : checked.code;
};

describe('a value of a field (CAT-010, P6.8.1)', () => {
  it.each([
    ['text', ' Oak ', 'Oak'],
    ['text', 'two\nlines', 'invalid_format'],
    ['text', 5, 'invalid_type'],
    ['text', 'x'.repeat(501), 'too_big'],
    ['multiline_text', 'one\r\ntwo', 'one\ntwo'],
    ['rich_text', '<p>Safe</p><script>alert(1)</script>', '<p>Safe</p>'],
    ['rich_text', '<script>alert(1)</script>', null],
    ['number', 2.5, 2.5],
    ['number', '2.5', 'invalid_type'],
    ['boolean', false, false],
    ['boolean', 'false', 'invalid_type'],
    ['date', '2026-12-24', '2026-12-24'],
    ['date', '2026-02-30', 'invalid_format'],
    ['date', '24.12.2026', 'invalid_format'],
    ['color', '#1A2B3C', '#1a2b3c'],
    ['color', 'red', 'invalid_format'],
    ['url', 'https://example.com/care', 'https://example.com/care'],
    ['url', 'javascript:alert(1)', 'invalid_format'],
    ['url', '/care', 'invalid_format'],
    ['image', ' med_1 ', 'med_1'],
    ['text', '   ', null],
    ['date', '', null],
  ] as const)('%s: %j is %j', (type, value, stored) => {
    expect(check(field(type), value)).toBe(stored);
  });

  it('is within the bounds of its field, and one of its choices', () => {
    const number = field('number', { rules: { min: 0, max: 10, choices: [] } });
    expect([-1, 0, 10, 10.5].map((value) => check(number, value))).toEqual([
      'too_small',
      0,
      10,
      'too_big',
    ]);
    const text = field('text', { rules: { min: 2, max: 3, choices: [] } });
    // Counted as people count: one emoji is one.
    expect(['a', 'ab', '🎁🎁🎁', 'abcd'].map((value) => check(text, value))).toEqual([
      'too_small',
      'ab',
      '🎁🎁🎁',
      'too_big',
    ]);
    const choice = field('text', { rules: { ...NO_RULES, choices: ['Oak', 'Pine'] } });
    expect([check(choice, 'Oak'), check(choice, 'oak')]).toEqual(['Oak', 'invalid_value']);
  });
});

describe('a field', () => {
  const codes = (changes: Partial<MetafieldDefinition>, type: MetafieldType = 'text') =>
    definitionIssues(field(type, changes)).map(({ path, code }) => `${path} ${code}`);

  it('of a customer or an order is never public', () => {
    expect(codes({ ownerType: 'customer' })).toEqual(['isVisible not_allowed']);
    expect(codes({ ownerType: 'order', isVisible: false })).toEqual([]);
  });

  it('has the rules its type can have', () => {
    expect(codes({ rules: { min: 5, max: 2, choices: [] } })).toEqual(['rules.max below_minimum']);
    expect(codes({ rules: { min: 1.5, max: 600, choices: [] } })).toEqual([
      'rules.min invalid_value',
      'rules.max invalid_value',
    ]);
    expect(codes({ rules: { min: -3, max: 2.5, choices: [] } }, 'number')).toEqual([]);
    expect(codes({ rules: { min: 1, max: null, choices: ['a'] } }, 'date')).toEqual([
      'rules.min not_allowed',
      'rules.choices not_allowed',
    ]);
    expect(codes({ rules: { ...NO_RULES, choices: ['a', 'a'] } })).toEqual([
      'rules.choices duplicate',
    ]);
  });
});

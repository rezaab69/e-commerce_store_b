import { expect, it } from 'vitest';

import { sourcesOf } from './sources.ts';

it('gives settings each value in the words of the store’s language (CAT-010)', () => {
  const field = (key: string, type: 'number' | 'date' | 'text', value: string | number) => ({
    key,
    name: key,
    type,
    value,
    image: null,
  });
  const sources = sourcesOf(
    [
      field('weight', 'number', 1234.5),
      field('made', 'date', '2026-12-24'),
      field('care', 'text', 'Dust it'),
    ],
    'de',
  );
  expect([...sources].map(([key, { text }]) => [key, text])).toEqual([
    ['weight', '1.234,5'],
    ['made', '24.12.2026'],
    ['care', 'Dust it'],
  ]);
});

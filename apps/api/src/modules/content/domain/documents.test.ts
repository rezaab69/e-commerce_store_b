import { describe, expect, it } from 'vitest';

import { isShown, nextPublishedAt, uniqueTags } from './documents.ts';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const EARLIER = new Date('2026-12-01T10:00:00.000Z');
const LATER = new Date('2027-01-01T10:00:00.000Z');

describe('when a page or article is shown', () => {
  it('is from its time on', () => {
    expect([null, EARLIER, NOW, LATER].map((at) => isShown(at, NOW))).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it.each([
    ['nothing said', EARLIER, {}, EARLIER],
    ['hidden', EARLIER, { published: false }, null],
    ['published for the first time', null, { published: true }, NOW],
    ['published again', EARLIER, { published: true }, EARLIER],
    ['published ahead of its time', LATER, { published: true }, NOW],
    ['given a time', null, { publishedAt: LATER }, LATER],
    ['its time taken away', LATER, { publishedAt: null }, null],
  ])('%s', (_, current, change, expected) => {
    expect(nextPublishedAt(current, change, NOW)).toEqual(expected);
  });

  it('keeps a tag once, as it was first written', () => {
    expect(uniqueTags(['News', 'news', 'Craft', 'NEWS'])).toEqual(['News', 'Craft']);
  });
});

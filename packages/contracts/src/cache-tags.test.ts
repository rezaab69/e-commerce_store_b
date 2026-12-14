import { describe, expect, it } from 'vitest';

import { cacheTags } from './cache-tags.ts';

describe('cacheTags', () => {
  it('names the tags of storefront §8', () => {
    expect([
      cacheTags.store('s'),
      cacheTags.theme('t'),
      cacheTags.product('p'),
      cacheTags.collection('c'),
      cacheTags.menu('m'),
      cacheTags.page('g'),
      cacheTags.article('a'),
    ]).toEqual([
      'store:s',
      'theme:t',
      'product:p',
      'collection:c',
      'menu:m',
      'page:g',
      'article:a',
    ]);
  });
});

import { cacheTags } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import { cacheable, cachingHeaders, contentEtag, isCacheable, matchesEtag } from './cacheable.ts';

describe('cacheable responses', () => {
  it('carry each tag once, and how long they stay fresh', () => {
    const response = cacheable(
      { id: 'a' },
      { tags: [cacheTags.product('p1'), cacheTags.product('p1')], freshness: 'tagged' },
    );

    expect(isCacheable(response)).toBe(true);
    expect(isCacheable({ id: 'a' })).toBe(false);
    expect(cachingHeaders(response)).toEqual({
      'cache-control': 'private, no-cache',
      'x-cache-tags': 'product:p1',
    });
    expect(cachingHeaders({ tags: [], freshness: 'never' })).toEqual({
      'cache-control': 'private, no-store',
    });
  });

  it('have an ETag that changes with their content only', () => {
    expect(contentEtag({ id: 'a' })).toBe(contentEtag({ id: 'a' }));
    expect(contentEtag({ id: 'a' })).not.toBe(contentEtag({ id: 'b' }));
  });

  it.each([
    [undefined, false],
    ['W/"abc"', true],
    ['"abc"', true],
    ['"x", W/"abc"', true],
    ['*', true],
    ['"abcd"', false],
    ['abc', false],
  ])('match If-None-Match %s: %s', (header, expected) => {
    expect(matchesEtag(header, 'W/"abc"')).toBe(expected);
  });
});

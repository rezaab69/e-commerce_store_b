import { describe, expect, it } from 'vitest';

import { listingIndexing } from './indexing.ts';
import { matchRoute } from './routes.ts';

const domain = 'lamps.stores.localhost';
const page = (segments: string[], query: Record<string, string[]> = {}) =>
  listingIndexing(matchRoute(segments), {
    path: `/${segments.join('/')}`,
    query,
    domain,
  });

describe('what search engines are told about listing pages', () => {
  it('a collection is its own canonical page, and indexed', () => {
    expect(page(['collections', 'lighting'])).toEqual({
      alternates: { canonical: 'http://lamps.stores.localhost:3000/collections/lighting' },
    });
    expect(page(['collections', 'lighting'], { utm_source: ['mail'] })).not.toHaveProperty(
      'robots',
    );
  });

  it.each([
    ['sorted', { sort: ['price'] }],
    ['filtered', { vendor: ['Acme'], option: ['Size:L'] }],
    ['priced', { minPrice: ['10'] }],
    ['past its first page', { cursor: ['abc'] }],
  ])('a collection %s is a view of it: not indexed, its links followed', (_how, query) => {
    expect(page(['collections', 'lighting'], query)).toEqual({
      alternates: { canonical: 'http://lamps.stores.localhost:3000/collections/lighting' },
      robots: { index: false, follow: true },
    });
  });

  it('search results are never indexed', () => {
    expect(page(['search'], { q: ['lamp'] })).toEqual({ robots: { index: false, follow: true } });
    expect(page(['search'])).toEqual({ robots: { index: false, follow: true } });
  });

  it('says nothing of other pages, which P3-WP8 describes', () => {
    expect(page([])).toEqual({});
    expect(page(['products', 'lantern'], { sort: ['price'] })).toEqual({});
    expect(page(['nowhere', 'at', 'all', 'here'])).toEqual({});
  });
});

import { describe, expect, it } from 'vitest';

import { placeOf } from './place.ts';

describe('placeOf', () => {
  it('is the home page without segments', () => {
    expect(placeOf(undefined)).toEqual({ segments: [], path: '/' });
  });

  it('keeps Latin handles as they are', () => {
    expect(placeOf(['products', 'oak-lamp'])).toEqual({
      segments: ['products', 'oak-lamp'],
      path: '/products/oak-lamp',
    });
  });

  it('decodes the segments Next.js gives a page encoded, and encodes the path once', () => {
    const handle = 'لباس-زنانه';
    expect(placeOf(['collections', encodeURIComponent(handle)])).toEqual({
      segments: ['collections', handle],
      path: `/collections/${encodeURIComponent(handle)}`,
    });
  });

  it('keeps a segment that does not decode', () => {
    expect(placeOf(['products', '100%']).segments).toEqual(['products', '100%']);
  });
});

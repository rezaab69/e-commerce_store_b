import { describe, expect, it } from 'vitest';

import { alternateTypeOf, pathWithTemplate } from './preview-template.ts';

describe('a page shown with another template', () => {
  it('names an alternate in its address, and no usual one', () => {
    expect(pathWithTemplate('/pages/about?a=1', 'page.wide')).toBe(
      '/pages/about?a=1&previewTemplate=page.wide',
    );
    expect(pathWithTemplate('/pages/about?previewTemplate=page.wide', 'page')).toBe('/pages/about');
  });

  it('is of a type that can have alternates', () => {
    expect(['page.wide', 'product', 'index', 'group.header'].map(alternateTypeOf)).toEqual([
      'page',
      'product',
      null,
      null,
    ]);
  });
});

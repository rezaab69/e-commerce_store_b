import { describe, expect, it } from 'vitest';

import { emptyTemplate, isTemplateKey, templateTypeOf } from './template.ts';

describe('template keys', () => {
  it('names a template type, an alternate of one, or a section group', () => {
    expect(templateTypeOf('index')).toBe('index');
    expect(templateTypeOf('product.sale')).toBe('product');
    expect(templateTypeOf('list-collections')).toBe('list-collections');
    expect(templateTypeOf('404')).toBe('404');
    expect(templateTypeOf('page.contact_us')).toBe('page');
    expect(templateTypeOf('group.header')).toBe('group.header');
    expect(templateTypeOf('group.footer')).toBe('group.footer');
  });

  it('refuses anything else', () => {
    for (const key of [
      '',
      'checkout',
      'group.sidebar',
      'product.',
      'product.Sale',
      'product.a.b',
      'Index',
    ]) {
      expect(isTemplateKey(key)).toBe(false);
    }
    expect(isTemplateKey('collection.sale-2026')).toBe(true);
  });

  it('starts a new template empty', () => {
    expect(emptyTemplate()).toEqual({ schemaVersion: 1, sections: {}, order: [] });
  });
});

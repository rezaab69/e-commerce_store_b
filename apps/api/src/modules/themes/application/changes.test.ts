import { describe, expect, it } from 'vitest';

import { changesBetween, sameContent, type ThemeContent } from './changes.ts';

const section = (type: string, extra: object = {}) => ({ type, ...extra });

function content(
  sections: Record<string, object>,
  order = Object.keys(sections),
  settings: Record<string, unknown> = {},
): ThemeContent {
  return {
    settings,
    templates: [{ key: 'index', document: { schemaVersion: 1, sections, order } }],
  };
}

const HERO = section('hero', { settings: { height: 70 } });
const TEXT = section('rich-text', { name: 'About us' });

describe('what publishing changes', () => {
  it('is nothing between equal states, whatever the order of their members', () => {
    const a = content({ a: HERO, b: TEXT });
    const b = content({ b: TEXT, a: { settings: { height: 70 }, type: 'hero' } }, ['a', 'b']);
    expect(changesBetween(a, b)).toEqual({ settings: [], templates: [] });
    expect(sameContent(a, b)).toBe(true);
    expect(sameContent(a, content({ b: TEXT }))).toBe(false);
  });

  it('names the settings set, changed and unset', () => {
    const before = content({}, [], { radius: 2, accent: '#fff', logo: { id: 'a' } });
    const after = content({}, [], { radius: 4, logo: { id: 'a' }, width: 90 });
    expect(changesBetween(before, after).settings).toEqual(['accent', 'radius', 'width']);
    expect(sameContent(before, after)).toBe(false);
  });

  it('names the sections added, removed and changed, with the merchant’s names', () => {
    const before = content({ a: HERO, b: TEXT, c: section('gallery') });
    const after = content({
      a: section('hero', { settings: { height: 80 } }),
      c: section('gallery'),
      d: section('rich-text', { name: 'News' }),
    });
    expect(changesBetween(before, after).templates).toEqual([
      {
        key: 'index',
        added: [{ id: 'd', type: 'rich-text', name: 'News' }],
        removed: [{ id: 'b', type: 'rich-text', name: 'About us' }],
        changed: [{ id: 'a', type: 'hero', name: null }],
        reordered: false,
      },
    ]);
  });

  it('says when the sections that stay are in another order', () => {
    const sections = { a: HERO, b: TEXT };
    expect(changesBetween(content(sections), content(sections, ['b', 'a'])).templates).toEqual([
      { key: 'index', added: [], removed: [], changed: [], reordered: true },
    ]);
  });

  it('lists a template that only one of the states has', () => {
    const empty: ThemeContent = { settings: {}, templates: [] };
    expect(changesBetween(empty, content({ a: HERO })).templates).toMatchObject([
      { key: 'index', added: [{ id: 'a' }], removed: [] },
    ]);
    expect(changesBetween(content({ a: HERO }), empty).templates).toMatchObject([
      { key: 'index', added: [], removed: [{ id: 'a' }] },
    ]);
  });
});

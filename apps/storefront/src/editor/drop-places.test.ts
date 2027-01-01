import { describe, expect, it } from 'vitest';

import { type Box, type DragInto, findPlace, type Places } from './drop-places.ts';

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  width,
  height,
});
const section = (template: string, sectionId: string, at: Box) => ({
  target: { template, sectionId, blockId: null },
  box: at,
});
const block = (blockId: string, at: Box) => ({
  target: { template: 'index', sectionId: 'columns', blockId },
  box: at,
});

const places = (rtl = false): Places => ({
  sections: () => [
    section('group.header', 'head', box(0, 0, 1000, 100)),
    section('index', 'hero', box(0, 100, 1000, 400)),
    section('index', 'hidden', box(0, 0, 0, 0)),
    section('index', 'columns', box(0, 500, 1000, 200)),
  ],
  blocks: ({ sectionId }) =>
    sectionId === 'columns'
      ? [block('a', box(0, 500, 500, 200)), block('b', box(500, 500, 500, 200))]
      : [],
  empty: (template) => (template === 'product' ? box(0, 0, 1000, 900) : null),
  rtl,
});

describe('where a drag would go (P5-WP11)', () => {
  it('is beside the nearest section of a template that takes it', () => {
    const into: DragInto = { kind: 'section', templates: ['index'] };
    const at = (y: number) => findPlace(places(), into, 500, y)?.place;
    expect(at(10)).toEqual({ template: 'index', sectionId: 'hero', blockId: null, edge: 'before' });
    expect(at(450)).toMatchObject({ sectionId: 'hero', edge: 'after' });
    expect(at(9_000)).toMatchObject({ sectionId: 'columns', edge: 'after' });
    expect(findPlace(places(), into, 500, 450)?.line).toEqual(box(0, 498, 1000, 4));
  });

  it('is in a template that has no section yet', () => {
    const found = findPlace(places(), { kind: 'section', templates: ['product'] }, 5, 5);
    expect(found?.place).toMatchObject({ template: 'product', sectionId: null });
    expect(findPlace(places(), { kind: 'section', templates: ['cart'] }, 5, 5)).toBeNull();
  });

  it('is beside a block, along the direction in which blocks follow each other', () => {
    const columns = { template: 'index', sectionId: 'columns', blockId: null };
    const into: DragInto = { kind: 'block', sections: [columns] };
    const at = (x: number, rtl = false) => findPlace(places(rtl), into, x, 600);
    expect(at(100)?.place).toMatchObject({ blockId: 'a', edge: 'before' });
    expect(at(450)?.place).toMatchObject({ blockId: 'a', edge: 'after' });
    expect(at(450)?.line).toEqual(box(498, 500, 4, 200));
    expect(at(100, true)?.place).toMatchObject({ blockId: 'a', edge: 'after' });
    expect(at(100, true)?.line).toEqual(box(-2, 500, 4, 200));
  });

  it('is in a section without blocks, but not in one that does not take it', () => {
    const hero = { template: 'index', sectionId: 'hero', blockId: null };
    const found = findPlace(places(), { kind: 'block', sections: [hero] }, 5, 600);
    expect(found?.place).toEqual({ ...hero, edge: 'after' });
    expect(findPlace(places(), { kind: 'block', sections: [] }, 5, 5)).toBeNull();
  });
});

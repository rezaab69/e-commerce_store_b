import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  countMenuItems,
  flattenMenu,
  MENU_DEPTH_MAX,
  MENU_ITEMS_MAX,
  type MenuItemNode,
  menuIssues,
  menuTree,
} from './menus.ts';

const home = { type: 'home' } as const;

function item(title: string, items: MenuItemNode[] = []): MenuItemNode {
  return { title, link: home, items };
}

function ids(): () => Uuid {
  let next = 0;
  return () => {
    next += 1;
    // Verified boundary: a test's identifiers only need to be distinct.
    return `00000000-0000-7000-8000-${String(next).padStart(12, '0')}` as Uuid;
  };
}

describe('a menu’s items (CNT-001)', () => {
  it('nest three levels deep', () => {
    const items = [item('Shop', [item('Lighting', [item('Lanterns')])]), item('About')];

    expect(MENU_DEPTH_MAX).toBe(3);
    expect(menuIssues(items)).toEqual([]);
    expect(countMenuItems(items)).toBe(4);
  });

  it('refuse a fourth level, by the path of the items that are too deep', () => {
    const items = [item('Home'), item('Shop', [item('A', [item('B', [item('C'), item('D')])])])];

    expect(menuIssues(items)).toEqual([
      {
        path: 'items[1].items[0].items[0].items',
        code: 'too_deep',
        message: 'Menus nest at most 3 levels deep.',
      },
    ]);
  });

  it('hold at most 200 items at every level together', () => {
    const many = Array.from({ length: MENU_ITEMS_MAX }, (_, index) =>
      item(`Item ${String(index)}`),
    );

    expect(menuIssues(many)).toEqual([]);
    expect(menuIssues([...many.slice(1), item('Shop', [item('One more')])])).toEqual([
      { path: 'items', code: 'too_many', message: 'A menu holds at most 200 items.' },
    ]);
  });
});

describe('a menu’s rows', () => {
  it('list parents before their children, each with its place among its siblings', () => {
    const items = [
      item('Shop', [item('Lighting', [item('Lanterns')]), item('Kitchen')]),
      item('About'),
    ];
    const rows = flattenMenu(items, ids());

    expect(rows.map(({ title, position }) => [title, position])).toEqual([
      ['Shop', 0],
      ['Lighting', 0],
      ['Lanterns', 0],
      ['Kitchen', 1],
      ['About', 1],
    ]);
    const byTitle = new Map(rows.map((row) => [row.title, row]));
    expect(byTitle.get('Shop')?.parentId).toBeNull();
    expect(byTitle.get('Lanterns')?.parentId).toBe(byTitle.get('Lighting')?.id);
    expect(byTitle.get('Kitchen')?.parentId).toBe(byTitle.get('Shop')?.id);
  });

  it('make the same tree again, whatever order they are read in', () => {
    const items = [
      item('Shop', [item('Lighting', [item('Lanterns')]), item('Kitchen')]),
      item('About'),
    ];
    const rows = flattenMenu(items, ids());
    const tree = menuTree(rows.toReversed());

    const titles = (nodes: readonly MenuItemNode[]): unknown =>
      nodes.map((node) => [node.title, titles(node.items)]);
    expect(titles(tree)).toEqual(titles(items));
    expect(tree[0]?.id).toBe(rows[0]?.id);
  });

  it('leave out an item whose parent is missing', () => {
    const rows = flattenMenu([item('Shop', [item('Lighting')])], ids());

    expect(menuTree(rows.slice(1))).toEqual([]);
  });
});

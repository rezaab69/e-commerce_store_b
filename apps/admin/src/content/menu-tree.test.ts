import { describe, expect, it } from 'vitest';

import {
  addItem,
  canNest,
  countItems,
  type EditorItem,
  editorItemsOf,
  moveItem,
  nestItem,
  removeItem,
  requestItemsOf,
  unnestItem,
  updateItem,
} from './menu-tree.ts';

function item(title: string, items: EditorItem[] = []): EditorItem {
  return { key: title, title, link: { type: 'home' }, items };
}

/** The tree as titles, children in brackets. */
function shape(items: readonly EditorItem[]): string {
  return items
    .map((node) => (node.items.length === 0 ? node.title : `${node.title}[${shape(node.items)}]`))
    .join(',');
}

const TREE = [item('A', [item('A1'), item('A2', [item('A2a')])]), item('B'), item('C')];

describe('the menu editor’s tree (P3.6.2)', () => {
  it('reads a menu and writes the request, children included', () => {
    let key = 0;
    const read = editorItemsOf(
      [
        {
          id: 'mi_1',
          title: 'Shop',
          link: { type: 'collections' },
          items: [{ id: 'mi_2', title: 'Lamps', link: { type: 'search' }, items: [] }],
        },
      ],
      () => `k${String((key += 1))}`,
    );

    expect(read.map(({ key: k }) => k)).toEqual(['k1']);
    expect(requestItemsOf(read)).toEqual([
      {
        title: 'Shop',
        link: { type: 'collections' },
        items: [{ title: 'Lamps', link: { type: 'search' }, items: [] }],
      },
    ]);
    expect(countItems(TREE)).toBe(6);
  });

  it('moves an item among its siblings, and not past the ends', () => {
    expect(shape(moveItem(TREE, [1], -1))).toBe('B,A[A1,A2[A2a]],C');
    expect(shape(moveItem(TREE, [0, 1], -1))).toBe('A[A2[A2a],A1],B,C');
    expect(moveItem(TREE, [2], 1)).toBe(TREE);
    expect(moveItem(TREE, [0], -1)).toBe(TREE);
  });

  it('nests an item under the one before it, within three levels', () => {
    expect(shape(nestItem(TREE, [1]))).toBe('A[A1,A2[A2a],B],C');
    expect(shape(nestItem(TREE, [2]))).toBe('A[A1,A2[A2a]],B[C]');
    expect(canNest(TREE, [0])).toBe(false);
    // A2 has a child: under A1 it would be four levels deep.
    expect(canNest(TREE, [0, 1])).toBe(false);
    expect(nestItem(TREE, [0, 1])).toBe(TREE);
  });

  it('moves an item out of its parent, to just after it', () => {
    expect(shape(unnestItem(TREE, [0, 1, 0]))).toBe('A[A1,A2,A2a],B,C');
    expect(shape(unnestItem(TREE, [0, 0]))).toBe('A[A2[A2a]],A1,B,C');
    expect(unnestItem(TREE, [1])).toBe(TREE);
  });

  it('adds, changes and removes items', () => {
    expect(shape(addItem(TREE, [0, 1], item('A2b')))).toBe('A[A1,A2[A2a,A2b]],B,C');
    expect(shape(addItem(TREE, [], item('D')))).toBe('A[A1,A2[A2a]],B,C,D');
    expect(addItem(TREE, [0, 1, 0], item('too deep'))).toBe(TREE);
    expect(shape(updateItem(TREE, [0, 0], { title: 'First' }))).toBe('A[First,A2[A2a]],B,C');
    expect(shape(removeItem(TREE, [0, 1]))).toBe('A[A1],B,C');
  });
});

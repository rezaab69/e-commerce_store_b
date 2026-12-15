import type { MenuItemInput } from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { MenuItemNode, StoredMenuItem } from '../domain/menus.ts';
import { itemsOfRequest, menuBody } from './menu-bodies.ts';

const uuid = (n: number) => `0193b6d4-0000-7000-8000-${String(n).padStart(12, '0')}` as Uuid;

const RESOURCES = ['product', 'collection', 'page', 'blog'] as const;

const REQUESTED: MenuItemInput[] = [
  { title: 'Home', link: { type: 'home' }, items: [] },
  { title: 'Help', link: { type: 'url', url: '/pages/help' } },
  ...RESOURCES.map((type, index) => ({
    title: type,
    link: { type, id: encodeTypeId(ID_PREFIXES[type], uuid(index + 1)) },
    items: [{ title: 'Child', link: { type: 'search' as const } }],
  })),
];

let next = 100;
function stored(nodes: readonly MenuItemNode[]): StoredMenuItem[] {
  return nodes.map((node) => ({ ...node, id: uuid((next += 1)), items: stored(node.items) }));
}

describe('menu bodies', () => {
  it('turns every kind of link into the domain’s and back', () => {
    const nodes = itemsOfRequest(REQUESTED);
    expect(nodes[2]).toEqual({
      title: 'product',
      link: { type: 'product', id: uuid(1) },
      items: [{ title: 'Child', link: { type: 'search' }, items: [] }],
    });
    expect(nodes[1]?.items).toEqual([]);

    const body = menuBody({
      id: uuid(50),
      handle: 'main-menu',
      title: 'Main menu',
      items: stored(nodes),
      version: 2,
      createdAt: new Date('2026-12-01T10:00:00.000Z'),
      updatedAt: new Date('2026-12-02T10:00:00.000Z'),
    });

    // The contract's recursive item type reads as `unknown` from outside it.
    const items = body.items as readonly {
      readonly id: string;
      readonly link: unknown;
      readonly items: readonly unknown[];
    }[];
    expect(body.id).toBe(encodeTypeId(ID_PREFIXES.menu, uuid(50)));
    expect(items.map(({ link }) => link)).toEqual(REQUESTED.map(({ link }) => link));
    expect(items.map((item) => item.items.length)).toEqual([0, 0, 1, 1, 1, 1]);
    expect(items[0]?.id).toMatch(/^mi_/);
    expect(body.updatedAt).toBe('2026-12-02T10:00:00.000Z');
  });
});

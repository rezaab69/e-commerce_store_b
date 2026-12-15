// Navigation menus (CNT-001; data model §8): a tree of items, each a title and a link, at most
// three levels deep and 200 items in all (NFR-SCAL-06). The tree is stored as rows, each naming its
// parent and its place among its siblings; this file turns one into the other and holds the
// limits. The contracts check each item's own fields.
import type { FieldIssue, Uuid } from '@sb/core';

export const MENU_DEPTH_MAX = 3;
export const MENU_ITEMS_MAX = 200;
/** How many menus one store may have. */
export const MENUS_MAX = 50;

export const FIXED_LINK_TYPES = ['home', 'search', 'collections'] as const;
export const RESOURCE_LINK_TYPES = ['product', 'collection', 'page', 'blog'] as const;

export type ResourceLinkType = (typeof RESOURCE_LINK_TYPES)[number];

/** Where an item goes: an address, a fixed page of the store, or a resource by identifier. */
export type MenuLink =
  | { readonly type: 'url'; readonly url: string }
  | { readonly type: (typeof FIXED_LINK_TYPES)[number] }
  | { readonly type: ResourceLinkType; readonly id: Uuid };

/** An item with its children; `id` once it is stored. */
export interface MenuItemNode {
  readonly id?: Uuid;
  readonly title: string;
  readonly link: MenuLink;
  readonly items: readonly MenuItemNode[];
}

/** A stored item. */
export interface MenuItemRow {
  readonly id: Uuid;
  readonly parentId: Uuid | null;
  readonly position: number;
  readonly title: string;
  readonly link: MenuLink;
}

export type StoredMenuItem = MenuItemNode & {
  readonly id: Uuid;
  readonly items: readonly StoredMenuItem[];
};

export function countMenuItems(items: readonly MenuItemNode[]): number {
  return items.reduce((total, item) => total + 1 + countMenuItems(item.items), 0);
}

/** What is wrong with a menu's items: too deep (by the path of the list too deep), or too many. */
export function menuIssues(items: readonly MenuItemNode[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const visit = (nodes: readonly MenuItemNode[], path: string, depth: number): void => {
    if (nodes.length === 0) return;
    if (depth > MENU_DEPTH_MAX) {
      issues.push({
        path,
        code: 'too_deep',
        message: `Menus nest at most ${String(MENU_DEPTH_MAX)} levels deep.`,
      });
      return;
    }
    for (const [index, node] of nodes.entries()) {
      visit(node.items, `${path}[${String(index)}].items`, depth + 1);
    }
  };
  visit(items, 'items', 1);
  if (countMenuItems(items) > MENU_ITEMS_MAX) {
    issues.push({
      path: 'items',
      code: 'too_many',
      message: `A menu holds at most ${String(MENU_ITEMS_MAX)} items.`,
    });
  }
  return issues;
}

/** The rows of a tree, each parent before its children, with new identifiers. */
export function flattenMenu(items: readonly MenuItemNode[], nextId: () => Uuid): MenuItemRow[] {
  const rows: MenuItemRow[] = [];
  const visit = (nodes: readonly MenuItemNode[], parentId: Uuid | null): void => {
    for (const [position, node] of nodes.entries()) {
      const id = nextId();
      rows.push({ id, parentId, position, title: node.title, link: node.link });
      visit(node.items, id);
    }
  };
  visit(items, null);
  return rows;
}

/** The tree of stored rows, in any order; a row whose parent is missing is left out. */
export function menuTree(rows: readonly MenuItemRow[]): StoredMenuItem[] {
  const children = new Map<Uuid | null, MenuItemRow[]>();
  for (const row of rows) {
    children.set(row.parentId, [...(children.get(row.parentId) ?? []), row]);
  }
  const build = (parentId: Uuid | null): StoredMenuItem[] =>
    (children.get(parentId) ?? [])
      .toSorted((a, b) => a.position - b.position)
      .map((row) => ({ id: row.id, title: row.title, link: row.link, items: build(row.id) }));
  return build(null);
}

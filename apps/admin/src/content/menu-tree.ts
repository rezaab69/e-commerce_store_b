// The menu editor's tree (P3.6.2; CNT-001): items with their children, each with a key of its own
// for React and for the controls that move it. Every change is a pure function that returns a new
// tree, or the same one when the change is not possible: an item never goes deeper than three
// levels, and moves stay among its siblings or one level up or down.
import { MENU_DEPTH_MAX, type MenuItem, type MenuItemInput, type MenuLink } from '@sb/contracts';

export interface EditorItem {
  readonly key: string;
  readonly title: string;
  readonly link: MenuLink;
  readonly items: readonly EditorItem[];
}

/** Where an item is: its index at each level, from the top. */
export type ItemPath = readonly number[];

export function editorItemsOf(items: readonly MenuItem[], nextKey: () => string): EditorItem[] {
  return items.map((item) => ({
    key: nextKey(),
    title: item.title,
    link: item.link,
    items: editorItemsOf(item.items, nextKey),
  }));
}

export function requestItemsOf(items: readonly EditorItem[]): MenuItemInput[] {
  return items.map((item) => ({
    title: item.title,
    link: item.link,
    items: requestItemsOf(item.items),
  }));
}

export function countItems(items: readonly EditorItem[]): number {
  return items.reduce((total, item) => total + 1 + countItems(item.items), 0);
}

/** The levels below and including `item`: 1 for an item without children. */
function depthOf(item: EditorItem): number {
  return 1 + Math.max(0, ...item.items.map(depthOf));
}

export function itemAt(items: readonly EditorItem[], path: ItemPath): EditorItem | undefined {
  const [first, ...rest] = path;
  if (first === undefined) return undefined;
  const item = items[first];
  return rest.length === 0 || item === undefined ? item : itemAt(item.items, rest);
}

/** `items` with the list at `parent` (the top for `[]`) changed by `change`. */
function changeList(
  items: readonly EditorItem[],
  parent: ItemPath,
  change: (list: readonly EditorItem[]) => readonly EditorItem[],
): readonly EditorItem[] {
  const [first, ...rest] = parent;
  if (first === undefined) return change(items);
  return items.map((item, index) =>
    index === first ? { ...item, items: changeList(item.items, rest, change) } : item,
  );
}

export function updateItem(
  items: readonly EditorItem[],
  path: ItemPath,
  change: Partial<Pick<EditorItem, 'title' | 'link'>>,
): readonly EditorItem[] {
  const index = path.at(-1);
  if (index === undefined) return items;
  return changeList(items, path.slice(0, -1), (list) =>
    list.map((item, at) => (at === index ? { ...item, ...change } : item)),
  );
}

/** Adds `item` at the end of the list at `parent` (the top for `[]`), unless it would be too deep. */
export function addItem(
  items: readonly EditorItem[],
  parent: ItemPath,
  item: EditorItem,
): readonly EditorItem[] {
  if (parent.length + depthOf(item) > MENU_DEPTH_MAX) return items;
  return changeList(items, parent, (list) => [...list, item]);
}

export function removeItem(items: readonly EditorItem[], path: ItemPath): readonly EditorItem[] {
  const index = path.at(-1);
  if (index === undefined) return items;
  return changeList(items, path.slice(0, -1), (list) => list.filter((_, at) => at !== index));
}

/** Moves the item one place earlier (`-1`) or later (`1`) among its siblings. */
export function moveItem(
  items: readonly EditorItem[],
  path: ItemPath,
  by: -1 | 1,
): readonly EditorItem[] {
  const index = path.at(-1);
  if (index === undefined) return items;
  return changeList(items, path.slice(0, -1), (list) => {
    const target = index + by;
    const moved = list[index];
    if (moved === undefined || target < 0 || target >= list.length) return list;
    const next = list.filter((_, at) => at !== index);
    next.splice(target, 0, moved);
    return next;
  });
}

/** Whether the item can go under the sibling before it, as its last child. */
export function canNest(items: readonly EditorItem[], path: ItemPath): boolean {
  const index = path.at(-1);
  const item = itemAt(items, path);
  if (index === undefined || index === 0 || item === undefined) return false;
  return path.length + depthOf(item) <= MENU_DEPTH_MAX;
}

/** Puts the item under the sibling before it, as its last child. */
export function nestItem(items: readonly EditorItem[], path: ItemPath): readonly EditorItem[] {
  if (!canNest(items, path)) return items;
  const index = path.at(-1) ?? 0;
  const item = itemAt(items, path);
  if (item === undefined) return items;
  return changeList(items, path.slice(0, -1), (list) =>
    list.flatMap((sibling, at) => {
      if (at === index) return [];
      return at === index - 1 ? [{ ...sibling, items: [...sibling.items, item] }] : [sibling];
    }),
  );
}

/** Moves the item out of its parent, to just after it. */
export function unnestItem(items: readonly EditorItem[], path: ItemPath): readonly EditorItem[] {
  if (path.length < 2) return items;
  const item = itemAt(items, path);
  const parentPath = path.slice(0, -1);
  const parentIndex = parentPath.at(-1) ?? 0;
  if (item === undefined) return items;
  const without = removeItem(items, path);
  return changeList(without, parentPath.slice(0, -1), (list) => {
    const next = [...list];
    next.splice(parentIndex + 1, 0, item);
    return next;
  });
}

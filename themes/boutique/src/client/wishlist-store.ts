// The wish list (P5-WP10): what a shopper saved to look at again, kept in their own browser and nowhere
// else, so it needs no account and tells the store nothing. It holds what a list shows of a piece
// but no price, which would go stale. Every heart and the list itself follow it, in other tabs too.
import { useSyncExternalStore } from 'react';

export interface WishedPiece {
  /** The product's identifier. */
  readonly id: string;
  readonly title: string;
  /** Its page on the store's host. */
  readonly href: string;
  readonly image: string | null;
}

const STORAGE_KEY = 'sb-wishlist';
/** Enough for any wardrobe, and small enough to keep. */
export const WISHES_MAX = 60;

const NOTHING: readonly WishedPiece[] = Object.freeze([]);

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
/** `/…`, never `//…` or `/\…`, which browsers read as another host. */
const isStorePath = (value: unknown): value is string =>
  isText(value) && /^\/(?![/\\])/u.test(value);
const isPicture = (value: unknown): value is string | null =>
  value === null || (isText(value) && /^(?:https?:\/\/|\/(?![/\\])|data:image\/)/u.test(value));

function pieceOf(value: unknown): WishedPiece[] {
  if (typeof value !== 'object' || value === null) return [];
  const { id, title, href, image = null } = value as Partial<Record<keyof WishedPiece, unknown>>;
  return isText(id) && isText(title) && isStorePath(href) && isPicture(image)
    ? [{ id, title, href, image }]
    : [];
}

/** What was kept, without anything that is not a piece: a browser's storage is anyone's to write. */
export function parseWishes(text: string | null): readonly WishedPiece[] {
  if (text === null) return NOTHING;
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.flatMap(pieceOf).slice(0, WISHES_MAX) : NOTHING;
  } catch {
    return NOTHING;
  }
}

let shown: readonly WishedPiece[] | null = null;
const listeners = new Set<() => void>();

function current(): readonly WishedPiece[] {
  if (shown !== null) return shown;
  try {
    shown = parseWishes(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // Storage is switched off: the list lasts as long as the page.
    shown = NOTHING;
  }
  return shown;
}

function show(pieces: readonly WishedPiece[]): void {
  shown = pieces;
  for (const listener of listeners) listener();
}

function keep(pieces: readonly WishedPiece[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(pieces));
  } catch {
    // Full or switched off: the page still shows it.
  }
  show(pieces);
}

function onStorage({ key, newValue }: StorageEvent): void {
  // `null` for a storage that was cleared.
  if (key === STORAGE_KEY || key === null) show(parseWishes(key === null ? null : newValue));
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

/** Forgets what the page shows, as a new page would. For tests. */
export function resetWishes(): void {
  shown = null;
}

/** Puts a piece first in the list, or takes it out. */
export function toggleWish(piece: WishedPiece): void {
  const pieces = current();
  const others = pieces.filter(({ id }) => id !== piece.id);
  keep(others.length === pieces.length ? [piece, ...pieces].slice(0, WISHES_MAX) : others);
}

/** What is on the list, the newest first; empty while the server renders. */
export function useWishes(): readonly WishedPiece[] {
  return useSyncExternalStore(subscribe, current, () => NOTHING);
}

// What was copied in the editor (P5-WP11): sections, blocks or an element's look. Kept in the
// browser, per store, so that it can be pasted on another page, in another theme or in another
// tab. It is read as something foreign: whatever does not have the shape is nothing.
import { TemplateStructure } from '@sb/contracts';
import type { Fragment } from '@sb/theme-sdk/document';
import { z } from 'zod';

const Block = z.looseObject({
  type: z.string(),
  settings: z.record(z.string(), z.unknown()).optional(),
  style: z.record(z.string(), z.unknown()).optional(),
});
const Copied = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('sections'), items: z.array(z.unknown()).min(1).max(100) }),
  z.object({ kind: z.literal('blocks'), items: z.array(Block).min(1).max(100) }),
]);
const Look = z.record(z.string(), z.unknown());

/** Sections as a template holds them, of what claims to be; `null` when one is not. */
export function readSections(
  items: readonly unknown[],
): Extract<Fragment, { readonly kind: 'sections' }>['items'] | null {
  const keyed = items.map((item, index) => [String(index), item] as const);
  const parsed = TemplateStructure.safeParse({
    sections: Object.fromEntries(keyed),
    order: keyed.map(([key]) => key),
  });
  if (!parsed.success) return null;
  return keyed.flatMap(([key]) => parsed.data.sections[key] ?? []);
}

export interface EditorClipboard {
  copy(fragment: Fragment): void;
  read(): Fragment | null;
  copyStyle(style: Readonly<Record<string, unknown>>): void;
  /** `null` when no look was copied; an element without one of its own has an empty one. */
  readStyle(): Readonly<Record<string, unknown>> | null;
}

export function createClipboard(
  storeId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> = window.localStorage,
): EditorClipboard {
  // Also here, for when the browser keeps nothing.
  const own = new Map<string, string>();
  const nameOf = (kind: string) => `sb.editor.${kind}.${storeId}`;
  const write = (kind: string, value: unknown) => {
    const text = JSON.stringify(value);
    own.set(kind, text);
    try {
      storage.setItem(nameOf(kind), text);
    } catch {
      // Full, or not allowed: it can still be pasted here.
    }
  };
  const readAs = (kind: string): unknown => {
    let text: string | null = null;
    try {
      text = storage.getItem(nameOf(kind));
    } catch {
      // Not allowed: see `write`.
    }
    text ??= own.get(kind) ?? null;
    if (text === null) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  };
  return {
    copy(fragment) {
      write('copied', fragment);
    },
    read() {
      const parsed = Copied.safeParse(readAs('copied'));
      if (!parsed.success) return null;
      if (parsed.data.kind === 'blocks') return { kind: 'blocks', items: parsed.data.items };
      const items = readSections(parsed.data.items);
      return items === null ? null : { kind: 'sections', items };
    },
    copyStyle(style) {
      write('style', style);
    },
    readStyle() {
      return Look.safeParse(readAs('style')).data ?? null;
    },
  };
}

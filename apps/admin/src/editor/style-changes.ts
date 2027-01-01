// Changes of an element's own look (ADR-031), as the style panel and the canvas make them: into
// the state that is edited, of the element or a part of it, through the document store.
import type { EditorMessage, PreviewTarget } from '@sb/contracts/editor-bridge';
import { applyPatch, type JsonPatch } from '@sb/core';
import {
  changeStyle,
  isLocked,
  STYLE_STATES,
  type StructureDocument,
  type StyleRules,
  type StyleSet,
  type StyleState,
} from '@sb/theme-sdk/document';

import type { EditorStore } from './document-store.ts';
import type { Device } from './frame-layout.ts';
import { readTemplate } from './structure.ts';

export const DEVICE_STATES: Readonly<Record<Device, StyleState>> = {
  desktop: 'base',
  tablet: 'tablet',
  mobile: 'mobile',
};

/** The key of a style's value among the texts: `slide-start` is `slideStart`. */
export const optionKey = (value: string): string =>
  value.replaceAll(/-(.)/g, (_, letter: string) => letter.toUpperCase());

export type StoredStyle = Readonly<Record<string, unknown>>;

const isMembers = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function instanceIn(document: StructureDocument, { sectionId, blockId }: PreviewTarget) {
  const section = document.sections[sectionId];
  return blockId === null ? section : section?.blocks?.[blockId];
}

/** The look an element has in a document; `null` without one. */
export function styleOf(document: unknown, target: PreviewTarget): StoredStyle | null {
  const template = readTemplate(document);
  return (template === null ? undefined : instanceIn(template, target)?.style) ?? null;
}

export function isLockedIn(document: unknown, target: PreviewTarget): boolean {
  const template = readTemplate(document);
  return template !== null && isLocked(template, target);
}

/** Where a value is in a style: of the element itself, or of a part of it. */
export function stylePath(part: string | null, state: StyleState, key: string): string[] {
  return [...(part === null ? [] : ['parts', part]), state, key];
}

/** The rules of the element or a part of it, by state. */
export function setOf(style: StoredStyle | null, part: string | null): StyleSet {
  const parts = style?.parts;
  const holder = part === null ? style : isMembers(parts) ? parts[part] : null;
  if (!isMembers(holder)) return {};
  return Object.fromEntries(
    STYLE_STATES.flatMap((state) => (isMembers(holder[state]) ? [[state, holder[state]]] : [])),
  );
}

/** What applies in a state unless it says something itself: the rules of the wider screens. */
export function inheritedRules(set: StyleSet, state: StyleState): StyleRules {
  if (state === 'base') return {};
  return state === 'mobile' ? { ...set.base, ...set.tablet } : { ...set.base };
}

interface StyleChange {
  readonly patch: JsonPatch;
  /** The look with it. */
  readonly style: StoredStyle | null;
}

/** Several values of a look at once, by path; `null` when nothing changes, or it is locked. */
export function styleChange(
  document: unknown,
  target: PreviewTarget,
  values: readonly (readonly [path: readonly string[], value: unknown])[],
): StyleChange | null {
  let current = document;
  const patch: JsonPatch[number][] = [];
  for (const [path, value] of values) {
    const template = readTemplate(current);
    const change = template === null ? null : changeStyle(template, target, path, value);
    if (change === null) continue;
    const applied = applyPatch(current, change.patch);
    if (!applied.ok) return null;
    current = applied.value.document;
    patch.push(...change.patch);
  }
  return patch.length === 0 ? null : { patch, style: styleOf(current, target) };
}

/** Stores values of a look; the preview hears of it from `followStyles`. */
export function setStyle(
  editor: EditorStore,
  target: PreviewTarget,
  values: readonly (readonly [path: readonly string[], value: unknown])[],
  run?: string,
): boolean {
  const state = editor.getState();
  const made = styleChange(state.parts[target.template]?.document, target, values);
  return made !== null && state.change(target.template, made.patch, run);
}

/** The look of every element of a template that has one, by the element. */
function stylesIn(
  document: unknown,
): Map<string, { blockId: string | null; sectionId: string; style: StoredStyle }> {
  const styles = new Map<
    string,
    { blockId: string | null; sectionId: string; style: StoredStyle }
  >();
  for (const [sectionId, section] of Object.entries(readTemplate(document)?.sections ?? {})) {
    const elements = [[null, section], ...Object.entries(section.blocks ?? {})] as const;
    for (const [blockId, { style }] of elements) {
      if (style !== undefined) {
        styles.set(JSON.stringify([sectionId, blockId]), { sectionId, blockId, style });
      }
    }
  }
  return styles;
}

/**
 * Shows every change of a look in the preview at once, whatever made it: the panel, the canvas, a
 * paste or an undo. Returns the way to stop.
 */
export function followStyles(
  editor: EditorStore,
  send: (message: EditorMessage) => void,
): () => void {
  return editor.subscribe(({ parts }, before) => {
    if (parts === before.parts) return;
    for (const [template, { document }] of Object.entries(parts)) {
      const known = before.parts[template];
      if (known === undefined || known.document === document) continue;
      const [was, is] = [stylesIn(known.document), stylesIn(document)];
      const sections = readTemplate(document)?.sections ?? {};
      for (const key of new Set([...was.keys(), ...is.keys()])) {
        const [old, now] = [was.get(key), is.get(key)];
        const element = now ?? old;
        if (element === undefined || old?.style === now?.style) continue;
        if (JSON.stringify(old?.style) === JSON.stringify(now?.style)) continue;
        const { sectionId, blockId } = element;
        // One that is gone is taken off the page by the server.
        const section = sections[sectionId];
        if (section === undefined) continue;
        if (blockId !== null && section.blocks?.[blockId] === undefined) continue;
        send({
          type: 'style',
          target: { template, sectionId, blockId },
          style: now === undefined ? null : { ...now.style },
        });
      }
    }
  });
}

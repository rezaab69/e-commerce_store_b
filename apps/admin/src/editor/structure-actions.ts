// What the structure pane does to the document store (P5.2.3): every change is made here, whether
// it came from a menu, a key or the pointer, then announced to screen readers, with focus on what
// it was about (NFR-A11Y-02).
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import {
  addBlock,
  addSection,
  duplicateElement,
  moveElement,
  removeElement,
  renameElement,
  setElementHidden,
  type StructureChange,
  type StructureDocument,
} from '@sb/theme-sdk/document';
import { useState } from 'react';
import { useTranslations } from 'use-intl';

import type { EditorStore } from './document-store.ts';
import type { ThemeText } from '../themes/theme-text.ts';
import { readTemplate, sameTarget, structureOf } from './structure.ts';

export interface StructureActions {
  /** What the last change did, for screen readers. */
  readonly announcement: string;
  addSection(template: string, type: string, preset: number): void;
  addBlock(section: PreviewTarget, type: string): void;
  duplicate(target: PreviewTarget): void;
  remove(target: PreviewTarget): void;
  setHidden(target: PreviewTarget, hidden: boolean): void;
  rename(target: PreviewTarget, name: string): void;
  move(target: PreviewTarget, to: number): void;
  /** One place up or down; at the end of the list it says so. */
  step(target: PreviewTarget, by: -1 | 1): void;
}

interface Place {
  readonly name: string;
  readonly index: number;
  readonly siblings: readonly PreviewTarget[];
}

export interface StructureActionsOptions {
  readonly editor: EditorStore;
  readonly text: ThemeText;
  readonly nextId: () => string;
  readonly select: (target: PreviewTarget | null) => void;
  /** Moves focus to an element's row, or to a template's "Add section" button. */
  readonly focus: (target: PreviewTarget | { readonly template: string }) => void;
}

export function useStructureActions({
  editor,
  text,
  nextId,
  select,
  focus,
}: StructureActionsOptions): StructureActions {
  const t = useTranslations('admin.editor.announcements');
  const [announcement, setAnnouncement] = useState('');

  const documentOf = (template: string): StructureDocument | null =>
    readTemplate(editor.getState().parts[template]?.document);

  /** An element's name and its place among its siblings, as the store has them now. */
  const placeOf = (target: PreviewTarget): Place | null => {
    const document = editor.getState().parts[target.template]?.document;
    const sections = structureOf(target.template, document, text) ?? [];
    const siblings =
      target.blockId === null
        ? sections
        : (sections.find((section) => section.target.sectionId === target.sectionId)?.blocks ?? []);
    const index = siblings.findIndex((item) => sameTarget(item.target, target));
    const item = siblings[index];
    return item === undefined
      ? null
      : { name: item.name, index, siblings: siblings.map((sibling) => sibling.target) };
  };

  /** Makes a change in a template; the element it was about, or `null` when it was refused. */
  const make = (
    template: string,
    changeOf: (document: StructureDocument) => StructureChange | null,
  ): PreviewTarget | null => {
    const document = documentOf(template);
    const change = document === null ? null : changeOf(document);
    if (change === null || !editor.getState().change(template, change.patch)) return null;
    return { template, ...change.element };
  };

  const announcePlace = (message: 'added' | 'duplicated' | 'moved', target: PreviewTarget) => {
    const place = placeOf(target);
    if (place === null) return;
    setAnnouncement(
      t(message, {
        name: place.name,
        position: place.index + 1,
        count: place.siblings.length,
      }),
    );
  };

  const added = (message: 'added' | 'duplicated', target: PreviewTarget | null) => {
    if (target === null) return;
    select(target);
    focus(target);
    announcePlace(message, target);
  };

  const move = (target: PreviewTarget, to: number) => {
    if (make(target.template, (document) => moveElement(document, target, to)) === null) return;
    select(target);
    focus(target);
    announcePlace('moved', target);
  };

  return {
    announcement,
    addSection(template, type, preset) {
      added(
        'added',
        make(template, (document) =>
          addSection(document, text.manifest, { key: template, type, preset, after: null, nextId }),
        ),
      );
    },
    addBlock({ template, sectionId }, type) {
      added(
        'added',
        make(template, (document) =>
          addBlock(document, text.manifest, { sectionId, type, after: null, nextId }),
        ),
      );
    },
    duplicate(target) {
      added(
        'duplicated',
        make(target.template, (document) =>
          duplicateElement(document, text.manifest, target, nextId),
        ),
      );
    },
    remove(target) {
      const place = placeOf(target);
      if (place === null) return;
      if (make(target.template, (document) => removeElement(document, target)) === null) return;
      const { selection } = editor.getState();
      const section = { ...target, blockId: null };
      const within = target.blockId === null && sameTarget({ ...selection, ...section }, section);
      if (sameTarget(selection, target) || (selection?.sectionId === target.sectionId && within)) {
        select(target.blockId === null ? null : section);
      }
      // What takes its place, else what was before it, else what holds it.
      focus(
        place.siblings[place.index + 1] ??
          place.siblings[place.index - 1] ??
          (target.blockId === null ? { template: target.template } : section),
      );
      setAnnouncement(t('removed', { name: place.name }));
    },
    setHidden(target, hidden) {
      const changed = make(target.template, (document) =>
        setElementHidden(document, target, hidden),
      );
      if (changed === null) return;
      focus(target);
      setAnnouncement(t(hidden ? 'hidden' : 'shown', { name: placeOf(target)?.name ?? '' }));
    },
    rename(target, name) {
      const changed = make(target.template, (document) => renameElement(document, target, name));
      focus(target);
      if (changed === null) return;
      setAnnouncement(t('renamed', { name: placeOf(target)?.name ?? '' }));
    },
    move,
    step(target, by) {
      const place = placeOf(target);
      if (place === null) return;
      const to = place.index + by;
      if (to < 0 || to >= place.siblings.length) {
        setAnnouncement(t(by === -1 ? 'first' : 'last', { name: place.name }));
        return;
      }
      move(target, to);
    },
  };
}

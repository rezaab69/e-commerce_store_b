// What the structure pane and the canvas do to the document store (P5.2.3, P5-WP11): every change
// is made here, whether it came from a menu, a key or the pointer, then announced to screen
// readers, with focus on what it was about (NFR-A11Y-02).
import type { DropPlace, PreviewTarget } from '@sb/contracts/editor-bridge';
import {
  addBlock,
  addSection,
  type ArrangeChange,
  duplicateElement,
  type Fragment,
  fragmentOf,
  insertBlocks,
  type InsertOutcome,
  insertSections,
  moveBlockTo,
  moveElement,
  removeElement,
  removeElements,
  renameElement,
  replaceStyle,
  setAll,
  setElementHidden,
  setElementLocked,
  stepElements,
  type StructureChange,
  type StructureDocument,
} from '@sb/theme-sdk/document';
import { useToast } from '@sb/ui';
import { useState } from 'react';
import { useTranslations } from 'use-intl';

import type { ThemeText } from '../themes/theme-text.ts';
import type { EditorClipboard } from './clipboard.ts';
import type { EditorStore } from './document-store.ts';
import { useRefusalText } from './refusals.ts';
import { dropPosition, readTemplate, sameTarget, structureOf } from './structure.ts';

type Sections = Extract<Fragment, { readonly kind: 'sections' }>['items'];
type Targets = readonly PreviewTarget[];

export interface StructureActions {
  /** What the last change did, for screen readers. */
  readonly announcement: string;
  /** After the section `after`, or last. */
  addSection(template: string, type: string, preset: number, after?: string | null): void;
  addBlock(section: PreviewTarget, type: string): void;
  /** Puts in sections that were kept; whether any was. */
  insert(template: string, sections: Sections, after: string | null): boolean;
  duplicate(target: PreviewTarget): void;
  remove(target: PreviewTarget): void;
  setHidden(target: PreviewTarget, hidden: boolean): void;
  setLocked(target: PreviewTarget, locked: boolean): void;
  rename(target: PreviewTarget, name: string): void;
  move(target: PreviewTarget, to: number): void;
  /** To where it was dropped: among its siblings or, for a block, in another section. */
  moveTo(target: PreviewTarget, place: DropPlace): void;
  /** One place up or down; at the end of the list it says so. */
  step(target: PreviewTarget, by: -1 | 1): void;

  /** The same for everything that is chosen, as one change. */
  duplicateAll(targets: Targets): void;
  /** Whether any was: what is locked stays, and it says so. */
  removeAll(targets: Targets): boolean;
  setAllHidden(targets: Targets, hidden: boolean): void;
  setAllLocked(targets: Targets, locked: boolean): void;
  stepAll(targets: Targets, by: -1 | 1): void;

  copy(targets: Targets): void;
  cut(targets: Targets): void;
  /** After what is selected; sections go last in `template` without a selection. */
  paste(selection: PreviewTarget | null, template: string): void;
  copyStyle(target: PreviewTarget): void;
  pasteStyle(targets: Targets): void;
  resetStyle(targets: Targets): void;
}

interface Place {
  readonly name: string;
  readonly index: number;
  readonly siblings: Targets;
}

export interface StructureActionsOptions {
  readonly editor: EditorStore;
  readonly text: ThemeText;
  readonly clipboard: EditorClipboard;
  readonly nextId: () => string;
  readonly select: (target: PreviewTarget | null, others?: Targets) => void;
  /** Moves focus to an element's row, or to a template's "Add section" button. */
  readonly focus: (target: PreviewTarget | { readonly template: string }) => void;
}

export function useStructureActions({
  editor,
  text,
  clipboard,
  nextId,
  select,
  focus,
}: StructureActionsOptions): StructureActions {
  const t = useTranslations('admin.editor.announcements');
  const toast = useToast();
  const refusalText = useRefusalText();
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
  const nameOf = (target: PreviewTarget): string => placeOf(target)?.name ?? '';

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

  /** Makes one change to several elements of a template; those it was about. */
  const makeAll = (
    template: string | undefined,
    changeOf: (document: StructureDocument) => ArrangeChange | null,
  ): PreviewTarget[] => {
    const document = template === undefined ? null : documentOf(template);
    const change = document === null ? null : changeOf(document);
    if (template === undefined || change === null) return [];
    if (!editor.getState().change(template, change.patch)) return [];
    return change.elements.map((element) => ({ template, ...element }));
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

  const added = (message: 'added' | 'duplicated' | 'moved', target: PreviewTarget | null) => {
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

  /** Puts sections or blocks in, says so, and says what could not be put in. */
  const put = (template: string, outcomeOf: (document: StructureDocument) => InsertOutcome) => {
    let outcome: InsertOutcome | null = null;
    const inserted = makeAll(template, (document) => {
      outcome = outcomeOf(document);
      return outcome.change;
    });
    const { left = 0, problem = null } = (outcome as InsertOutcome | null) ?? {};
    if (problem !== null) {
      toast({
        title: t(inserted.length === 0 ? 'notPasted' : 'pastedPartly', { count: left }),
        description:
          problem.code === 'not_allowed_here' ? t('notAllowedHere') : refusalText(problem),
        tone: inserted.length === 0 ? 'danger' : 'info',
      });
    }
    const [first, ...rest] = inserted;
    if (first === undefined) return false;
    select(first, rest);
    focus(first);
    if (rest.length === 0) announcePlace('added', first);
    else setAnnouncement(t('pasted', { count: inserted.length }));
    return true;
  };

  /** The template that sections go in: the selection's where it takes them, else the page's. */
  const pasteSections = (
    sections: Sections,
    selection: PreviewTarget | null,
    template: string,
  ): boolean => {
    const beside = selection?.template ?? template;
    const document = documentOf(beside);
    const taken =
      document !== null &&
      insertSections(document, text.manifest, {
        ...{ key: beside, items: sections, after: null, nextId },
      }).change !== null;
    const key = taken ? beside : template;
    const after = selection?.template === key ? selection.sectionId : null;
    return put(key, (current) =>
      insertSections(current, text.manifest, { key, items: sections, after, nextId }),
    );
  };

  const pasteFragment = (
    fragment: Fragment,
    selection: PreviewTarget | null,
    template: string,
  ): void => {
    if (fragment.kind === 'sections') {
      pasteSections(fragment.items, selection, template);
    } else if (selection === null) {
      toast({ title: t('notPasted', { count: 1 }), description: t('chooseSection') });
    } else {
      const { sectionId, blockId } = selection;
      put(selection.template, (document) =>
        insertBlocks(document, text.manifest, {
          ...{ sectionId, items: fragment.items, after: blockId, nextId },
        }),
      );
    }
  };

  const copied = (targets: Targets): boolean => {
    const document = documentOf(targets[0]?.template ?? '');
    const fragment = document === null ? null : fragmentOf(document, targets);
    if (fragment === null) {
      if (targets.length > 0) setAnnouncement(t('notCopied'));
      return false;
    }
    clipboard.copy(fragment);
    setAnnouncement(t('copied', { count: fragment.items.length }));
    return true;
  };

  /** Where the selection goes once `gone` are removed. */
  const removed = (gone: Targets) => {
    const { selection, others } = editor.getState();
    const left = [selection, ...others].filter(
      (it) =>
        it !== null &&
        !gone.some(
          (target) =>
            sameTarget(target, it) ||
            (target.blockId === null && sameTarget(target, { ...it, blockId: null })),
        ),
    ) as PreviewTarget[];
    const [first = null, ...rest] = left;
    select(first, rest);
  };

  const removeAll = (targets: Targets): boolean => {
    const gone = makeAll(targets[0]?.template, (document) => removeElements(document, targets));
    const [first] = gone;
    if (first === undefined) {
      if (targets.length > 0) toast({ title: t('isLocked'), tone: 'info' });
      return false;
    }
    removed(gone);
    focus(first.blockId === null ? { template: first.template } : { ...first, blockId: null });
    setAnnouncement(t('removedMany', { count: gone.length }));
    return true;
  };

  const setMember = (targets: Targets, member: 'disabled' | 'locked', value: boolean) => {
    const changed = makeAll(targets[0]?.template, (document) =>
      setAll(document, targets, member, value),
    );
    if (changed.length === 0) return;
    const words =
      member === 'locked'
        ? value
          ? 'lockedMany'
          : 'unlockedMany'
        : value
          ? 'hiddenMany'
          : 'shownMany';
    setAnnouncement(t(words, { count: changed.length }));
  };

  const setStyle = (
    targets: Targets,
    style: Readonly<Record<string, unknown>> | undefined,
    message: 'stylePasted' | 'styleReset',
  ) => {
    const changed = makeAll(targets[0]?.template, (document) =>
      replaceStyle(document, targets, style),
    );
    if (changed.length > 0) setAnnouncement(t(message, { count: changed.length }));
  };

  return {
    announcement,
    addSection(template, type, preset, after = null) {
      added(
        'added',
        make(template, (document) =>
          addSection(document, text.manifest, { key: template, type, preset, after, nextId }),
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
    insert(template, sections, after) {
      return put(template, (document) =>
        insertSections(document, text.manifest, { key: template, items: sections, after, nextId }),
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
      setAnnouncement(t(hidden ? 'hidden' : 'shown', { name: nameOf(target) }));
    },
    setLocked(target, locked) {
      const changed = make(target.template, (document) =>
        setElementLocked(document, target, locked),
      );
      if (changed === null) return;
      focus(target);
      setAnnouncement(t(locked ? 'locked' : 'unlocked', { name: nameOf(target) }));
    },
    rename(target, name) {
      const changed = make(target.template, (document) => renameElement(document, target, name));
      focus(target);
      if (changed === null) return;
      setAnnouncement(t('renamed', { name: nameOf(target) }));
    },
    move,
    moveTo(target, { sectionId, blockId, edge }) {
      const document = documentOf(target.template);
      if (document === null) return;
      if (target.blockId !== null && sectionId !== null && sectionId !== target.sectionId) {
        const order = document.sections[sectionId]?.blockOrder ?? [];
        const over = blockId === null ? order.length - 1 : order.indexOf(blockId);
        const to = edge === 'after' ? over + 1 : over;
        const [moved = null] = makeAll(target.template, (current) =>
          moveBlockTo(current, text.manifest, target, { sectionId, to }, nextId),
        );
        added('moved', moved);
        return;
      }
      const order =
        target.blockId === null
          ? document.order
          : (document.sections[target.sectionId]?.blockOrder ?? []);
      const over = order.indexOf((target.blockId === null ? sectionId : blockId) ?? '');
      if (over === -1) return;
      move(target, dropPosition(order.indexOf(target.blockId ?? target.sectionId), over, edge));
    },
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

    duplicateAll(targets) {
      const document = documentOf(targets[0]?.template ?? '');
      const fragment = document === null ? null : fragmentOf(document, targets);
      const last = targets.at(-1);
      if (fragment === null || last === undefined || document === null) return;
      // After the last of them on the page, however they were chosen.
      const order = document.order;
      const after = [...targets].sort(
        (a, b) =>
          order.indexOf(a.sectionId) - order.indexOf(b.sectionId) ||
          (document.sections[a.sectionId]?.blockOrder ?? []).indexOf(a.blockId ?? '') -
            (document.sections[b.sectionId]?.blockOrder ?? []).indexOf(b.blockId ?? ''),
      );
      pasteFragment(fragment, after.at(-1) ?? last, last.template);
    },
    removeAll,
    setAllHidden(targets, hidden) {
      setMember(targets, 'disabled', hidden);
    },
    setAllLocked(targets, locked) {
      setMember(targets, 'locked', locked);
    },
    stepAll(targets, by) {
      const moved = makeAll(targets[0]?.template, (document) =>
        stepElements(document, targets, by),
      );
      setAnnouncement(
        moved.length === 0
          ? t(by === -1 ? 'firstMany' : 'lastMany')
          : t('movedMany', { count: moved.length }),
      );
    },
    copy(targets) {
      copied(targets);
    },
    cut(targets) {
      if (copied(targets)) removeAll(targets);
    },
    paste(selection, template) {
      const fragment = clipboard.read();
      if (fragment === null) setAnnouncement(t('nothingCopied'));
      else pasteFragment(fragment, selection, template);
    },
    copyStyle(target) {
      const section = documentOf(target.template)?.sections[target.sectionId];
      const instance = target.blockId === null ? section : section?.blocks?.[target.blockId];
      if (instance === undefined) return;
      clipboard.copyStyle(instance.style ?? {});
      setAnnouncement(t('styleCopied', { name: nameOf(target) }));
    },
    pasteStyle(targets) {
      const style = clipboard.readStyle();
      if (style === null) setAnnouncement(t('nothingCopied'));
      else setStyle(targets, style, 'stylePasted');
    },
    resetStyle(targets) {
      setStyle(targets, undefined, 'styleReset');
    },
  };
}

// The editor's document store (storefront §12.1, §12.3; P5.1.5): the working copy as the API last
// answered it with the merchant's changes on top, what is selected, what is not saved yet, and
// the history. The working copy is in parts, each with a version of its own: the theme's settings
// (`settings`), and every template and section group, by its key. A change is a JSON Patch; its inverse is what undo
// applies, so undoing is a change like any other and is saved like one.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { applyPatch, compressPatch, type JsonPatch } from '@sb/core';
import { createStore, type StoreApi } from 'zustand/vanilla';

import { changedPlaces, touches } from './rebase.ts';
import { sameTarget } from './structure.ts';

export const HEADER_GROUP = 'group.header';
export const FOOTER_GROUP = 'group.footer';
/** The part that holds the theme's own settings. */
export const THEME_SETTINGS = 'settings';

/** The most changes that can be undone. */
export const HISTORY_MAX = 100;

/** How long a run of changes, such as typing in a field, may pause and stay one in the history. */
export const RUN_PAUSE_MS = 1_000;

interface EditorPart {
  readonly document: unknown;
  /** The document the API has, on which `unsaved` builds, and its version. */
  readonly base: unknown;
  readonly version: number;
  /** The changes the API does not have yet, in order; each is valid only whole. */
  readonly unsaved: readonly JsonPatch[];
  /** Whether the last change is part of a run, which is saved once it pauses. */
  readonly running: boolean;
}

interface Change {
  readonly part: string;
  readonly patch: JsonPatch;
  readonly inverse: JsonPatch;
  /** The run it is, and when that was last added to. */
  readonly run: { readonly key: string; readonly at: number } | null;
}

/** The page the preview shows. */
interface EditorPage {
  readonly path: string;
  readonly template: string;
}

export interface EditorState {
  readonly parts: Readonly<Record<string, EditorPart>>;
  readonly page: EditorPage;
  /** The address each template was last shown at. */
  readonly pages: Readonly<Record<string, string>>;
  /** A section or block; `null` stands for the theme itself. */
  readonly selection: PreviewTarget | null;
  /** What is chosen beside it (P5-WP11), in the same template. */
  readonly others: readonly PreviewTarget[];
  readonly done: readonly Change[];
  readonly undone: readonly Change[];

  /** Takes a part as the API answers it, unless it holds changes the API does not have yet. */
  load(part: string, document: unknown, version: number): void;
  /** Takes a part as the API has it, and drops the changes made to it here. */
  reset(part: string, document: unknown, version: number): void;
  /**
   * Takes a part as someone else changed it, with the unsaved changes made to it here on top;
   * `false`, and nothing done, when both changed the same place. What can no longer be undone
   * without undoing their changes leaves the history.
   */
  rebase(part: string, document: unknown, version: number): boolean;
  /**
   * Makes a change; `false`, and nothing done, when it does not fit the part. Changes one after
   * another with the same `run`, as typing in a field makes them, are one in the history.
   */
  change(part: string, patch: JsonPatch, run?: string): boolean;
  /** The part it changed; `null` when there is nothing to undo. */
  undo(): string | null;
  redo(): string | null;
  /** The API has the first `changes` of a part's unsaved ones: `document`, at `version`. */
  saved(part: string, changes: number, version: number, document: unknown): void;
  select(target: PreviewTarget | null, others?: readonly PreviewTarget[]): void;
  /** Chooses one more beside the others, or one less; one of another template alone. */
  toggle(target: PreviewTarget): void;
  /** The preview shows `page`: what is selected on another page no longer is. */
  show(page: EditorPage): void;
}

/** Everything that is chosen, the one the inspector shows first. */
export function chosenOf({
  selection,
  others,
}: Pick<EditorState, 'selection' | 'others'>): readonly PreviewTarget[] {
  return selection === null ? [] : [selection, ...others];
}

/** Whether a part holds changes the API does not have. */
export function isDirty({ parts }: Pick<EditorState, 'parts'>): boolean {
  return Object.values(parts).some(({ unsaved }) => unsaved.length > 0);
}

type Documents = Pick<EditorState, 'parts'>;

/** The parts with `patch` applied to one of them, and its inverse; `null` when it does not fit. */
function patchedParts(
  { parts }: Documents,
  part: string,
  patch: JsonPatch,
  running = false,
): (Documents & { readonly inverse: JsonPatch }) | null {
  const current = parts[part];
  if (current === undefined) return null;
  const result = applyPatch(current.document, patch);
  if (!result.ok) return null;
  const { document, inverse } = result.value;
  const changed = { ...current, document, unsaved: [...current.unsaved, patch], running };
  return { parts: { ...parts, [part]: changed }, inverse };
}

export type EditorStore = StoreApi<EditorState>;

/**
 * `history`, whose last change is the next to be used, without the changes to `part` that lead
 * through one of `places`: the last one that touches them, and those reached only after it.
 */
function still(
  history: readonly Change[],
  part: string,
  places: readonly string[],
): readonly Change[] {
  const lost = history.findLastIndex(
    (change) => change.part === part && touches([...change.patch, ...change.inverse], places),
  );
  return lost === -1
    ? history
    : history.filter((change, index) => change.part !== part || index > lost);
}

/** Adds `change` to the run it continues. */
function continued(earlier: Change, change: Change): Change {
  return {
    ...change,
    patch: compressPatch([...earlier.patch, ...change.patch]),
    inverse: compressPatch([...change.inverse, ...earlier.inverse]),
  };
}

export function createEditorStore(now: () => number = () => performance.now()): EditorStore {
  return createStore<EditorState>()((set, get) => ({
    parts: {},
    page: { path: '/', template: 'index' },
    pages: {},
    selection: null,
    others: [],
    done: [],
    undone: [],

    load(part, document, version) {
      const current = get().parts[part];
      if (current === undefined) get().reset(part, document, version);
      else if (current.unsaved.length === 0 && current.version < version) {
        get().rebase(part, document, version);
      }
    },

    reset(part, document, version) {
      const { parts, done, undone } = get();
      // Changed elsewhere: the history of this part no longer leads anywhere.
      const others = ({ part: changed }: Change) => changed !== part;
      set({
        parts: {
          ...parts,
          [part]: { document, base: document, version, unsaved: [], running: false },
        },
        done: done.filter(others),
        undone: undone.filter(others),
      });
    },

    rebase(part, document, version) {
      const { parts, done, undone } = get();
      const current = parts[part];
      if (current === undefined) return false;
      const places = changedPlaces(current.base, document);
      if (touches(current.unsaved.flat(), places)) return false;
      const result = applyPatch(document, current.unsaved.flat());
      if (!result.ok) return false;
      set({
        parts: {
          ...parts,
          [part]: { ...current, document: result.value.document, base: document, version },
        },
        done: still(done, part, places),
        undone: still(undone, part, places),
      });
      return true;
    },

    change(part, patch, key) {
      const result = patchedParts(get(), part, patch, key !== undefined);
      if (result === null) return false;
      const { parts, inverse } = result;
      const run = key === undefined ? null : { key, at: now() };
      const change = { part, patch, inverse, run };
      const before = get().done;
      const last = before.at(-1);
      const continues =
        run !== null &&
        get().undone.length === 0 &&
        last?.part === part &&
        last.run?.key === run.key &&
        run.at - last.run.at <= RUN_PAUSE_MS;
      const done = continues
        ? [...before.slice(0, -1), continued(last, change)]
        : [...before, change].slice(-HISTORY_MAX);
      set({ parts, done, undone: [] });
      return true;
    },

    undo() {
      const { done, undone } = get();
      const last = done.at(-1);
      if (last === undefined) return null;
      const result = patchedParts(get(), last.part, last.inverse);
      if (result === null) return null;
      set({ parts: result.parts, done: done.slice(0, -1), undone: [...undone, last] });
      return last.part;
    },

    redo() {
      const { done, undone } = get();
      const last = undone.at(-1);
      if (last === undefined) return null;
      const result = patchedParts(get(), last.part, last.patch);
      if (result === null) return null;
      set({ parts: result.parts, done: [...done, last], undone: undone.slice(0, -1) });
      return last.part;
    },

    saved(part, changes, version, document) {
      const { parts } = get();
      const current = parts[part];
      if (current === undefined) return;
      const unsaved = current.unsaved.slice(changes);
      set({ parts: { ...parts, [part]: { ...current, base: document, version, unsaved } } });
    },

    select(target, others = []) {
      set({ selection: target, others });
    },

    toggle(target) {
      const { selection, others } = get();
      const chosen = chosenOf({ selection, others });
      if (selection?.template !== target.template) {
        set({ selection: target, others: [] });
      } else if (chosen.some((it) => sameTarget(it, target))) {
        const [first = null, ...rest] = chosen.filter((it) => !sameTarget(it, target));
        set({ selection: first, others: rest });
      } else {
        // The last one chosen is the one the inspector shows once the others are let go.
        set({ selection: target, others: chosen });
      }
    },

    show(page) {
      const { selection, pages } = get();
      const shown = [HEADER_GROUP, page.template, FOOTER_GROUP];
      const stays = selection !== null && shown.includes(selection.template);
      set({
        page,
        pages: { ...pages, [page.template]: page.path },
        ...(stays ? {} : { selection: null, others: [] }),
      });
    },
  }));
}

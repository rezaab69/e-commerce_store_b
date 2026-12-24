// The editor's document store (storefront §12.1, §12.3; P5.1.5): the working copy as the API last
// answered it with the merchant's changes on top, what is selected, what is not saved yet, and
// the history. The working copy is in parts, each with a version of its own: the theme's settings
// (`settings`), and every template and section group, by its key. A change is a JSON Patch; its inverse is what undo
// applies, so undoing is a change like any other and is saved like one.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { applyPatch, type JsonPatch } from '@sb/core';
import { createStore, type StoreApi } from 'zustand/vanilla';

export const HEADER_GROUP = 'group.header';
export const FOOTER_GROUP = 'group.footer';

/** The most changes that can be undone. */
export const HISTORY_MAX = 100;

export interface EditorPart {
  readonly document: unknown;
  /** Of the document the API has, on which `unsaved` builds. */
  readonly version: number;
  /** The changes the API does not have yet, in order; each is valid only whole. */
  readonly unsaved: readonly JsonPatch[];
}

interface Change {
  readonly part: string;
  readonly patch: JsonPatch;
  readonly inverse: JsonPatch;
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
  readonly done: readonly Change[];
  readonly undone: readonly Change[];

  /** Takes a part as the API answers it, unless it holds changes the API does not have yet. */
  load(part: string, document: unknown, version: number): void;
  /** Takes a part as the API has it, and drops the changes made to it here. */
  reset(part: string, document: unknown, version: number): void;
  /** Makes a change; `false`, and nothing done, when it does not fit the part. */
  change(part: string, patch: JsonPatch): boolean;
  undo(): void;
  redo(): void;
  /** The API has the first `changes` of a part's unsaved ones, and gave it `version`. */
  saved(part: string, changes: number, version: number): void;
  select(target: PreviewTarget | null): void;
  /** The preview shows `page`: what is selected on another page no longer is. */
  show(page: EditorPage): void;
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
): (Documents & { readonly inverse: JsonPatch }) | null {
  const current = parts[part];
  if (current === undefined) return null;
  const result = applyPatch(current.document, patch);
  if (!result.ok) return null;
  const { document, inverse } = result.value;
  const changed = { ...current, document, unsaved: [...current.unsaved, patch] };
  return { parts: { ...parts, [part]: changed }, inverse };
}

export type EditorStore = StoreApi<EditorState>;

export function createEditorStore(): EditorStore {
  return createStore<EditorState>()((set, get) => ({
    parts: {},
    page: { path: '/', template: 'index' },
    pages: {},
    selection: null,
    done: [],
    undone: [],

    load(part, document, version) {
      const current = get().parts[part];
      if (current !== undefined && (current.unsaved.length > 0 || current.version >= version)) {
        return;
      }
      get().reset(part, document, version);
    },

    reset(part, document, version) {
      const { parts, done, undone } = get();
      // Changed elsewhere: the history of this part no longer leads anywhere.
      const others = ({ part: changed }: Change) => changed !== part;
      set({
        parts: { ...parts, [part]: { document, version, unsaved: [] } },
        done: done.filter(others),
        undone: undone.filter(others),
      });
    },

    change(part, patch) {
      const result = patchedParts(get(), part, patch);
      if (result === null) return false;
      const { parts, inverse } = result;
      const done = [...get().done, { part, patch, inverse }].slice(-HISTORY_MAX);
      set({ parts, done, undone: [] });
      return true;
    },

    undo() {
      const { done, undone } = get();
      const last = done.at(-1);
      if (last === undefined) return;
      const result = patchedParts(get(), last.part, last.inverse);
      if (result === null) return;
      set({ parts: result.parts, done: done.slice(0, -1), undone: [...undone, last] });
    },

    redo() {
      const { done, undone } = get();
      const last = undone.at(-1);
      if (last === undefined) return;
      const result = patchedParts(get(), last.part, last.patch);
      if (result === null) return;
      set({ parts: result.parts, done: [...done, last], undone: undone.slice(0, -1) });
    },

    saved(part, changes, version) {
      const { parts } = get();
      const current = parts[part];
      if (current === undefined) return;
      const unsaved = current.unsaved.slice(changes);
      set({ parts: { ...parts, [part]: { ...current, version, unsaved } } });
    },

    select(target) {
      set({ selection: target });
    },

    show(page) {
      const { selection, pages } = get();
      const shown = [HEADER_GROUP, page.template, FOOTER_GROUP];
      set({
        page,
        pages: { ...pages, [page.template]: page.path },
        selection: selection !== null && shown.includes(selection.template) ? selection : null,
      });
    },
  }));
}

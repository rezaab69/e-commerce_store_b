// Saves the editor's changes (storefront §12.3): each part's changes in the order they were made,
// one request at a time, at the version the last answer gave. A failure stops its part, whose
// changes stay in the document store until it is tried again or given up.
import { JSON_PATCH_MAX } from '@sb/contracts';
import type { JsonPatch } from '@sb/core';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { EditorStore } from './document-store.ts';

interface SaverState {
  readonly failures: Readonly<Record<string, unknown>>;
}

export interface SaverOptions {
  readonly editor: EditorStore;
  /** Sends one part's patch; resolves to the version it has then. */
  readonly save: (part: string, version: number, patch: JsonPatch) => Promise<number>;
}

export interface Saver {
  /** What failed, by part. */
  readonly state: StoreApi<SaverState>;
  /** Saves from now on, calling `onSaved` when the API has every change of a part; the answer stops it. */
  start(onSaved: (part: string) => void): () => void;
  /** Tries a part that failed again. */
  retry(part: string): void;
}

/** As many whole changes as one request takes: at least one. */
function nextChanges(unsaved: readonly JsonPatch[]): readonly JsonPatch[] {
  let operations = 0;
  const end = unsaved.findIndex((patch, index) => {
    operations += patch.length;
    return index > 0 && operations > JSON_PATCH_MAX;
  });
  return end === -1 ? unsaved : unsaved.slice(0, end);
}

export function createSaver({ editor, save }: SaverOptions): Saver {
  const state = createStore<SaverState>()(() => ({ failures: {} }));
  const saving = new Set<string>();
  let saved: ((part: string) => void) | null = null;

  const flush = async (part: string): Promise<void> => {
    if (saving.has(part) || part in state.getState().failures) return;
    saving.add(part);
    try {
      for (;;) {
        const current = editor.getState().parts[part];
        if (current === undefined || current.unsaved.length === 0) break;
        const changes = nextChanges(current.unsaved);
        const version = await save(part, current.version, changes.flat());
        editor.getState().saved(part, changes.length, version);
      }
      saved?.(part);
    } catch (error) {
      state.setState(({ failures }) => ({ failures: { ...failures, [part]: error } }));
    } finally {
      saving.delete(part);
    }
  };

  const flushAll = () => {
    for (const [part, { unsaved }] of Object.entries(editor.getState().parts)) {
      if (unsaved.length > 0) void flush(part);
    }
  };

  return {
    state,
    start(onSaved) {
      saved = onSaved;
      flushAll();
      return editor.subscribe(flushAll);
    },
    retry(part) {
      state.setState(({ failures }) => ({
        failures: Object.fromEntries(Object.entries(failures).filter(([key]) => key !== part)),
      }));
      void flush(part);
    },
  };
}

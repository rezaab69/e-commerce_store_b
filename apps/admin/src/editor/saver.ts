// Saves the editor's changes (storefront §12.3): each part's changes in the order they were made,
// one request at a time, at the version the last answer gave. A run of changes, such as typing in a
// field, is saved once it pauses. A failure stops its part, whose changes stay in the document
// store until it is tried again or given up.
import { JSON_PATCH_MAX } from '@sb/contracts';
import { compressPatch, type JsonPatch } from '@sb/core';
import { createStore, type StoreApi } from 'zustand/vanilla';

import type { EditorStore } from './document-store.ts';

/** How long a run of changes pauses before it is saved. */
export const SAVE_DELAY_MS = 250;

interface SaverState {
  readonly failures: Readonly<Record<string, unknown>>;
}

export interface SaverOptions {
  readonly editor: EditorStore;
  /** Sends one part's patch; resolves to the version it has then. */
  readonly save: (part: string, version: number, patch: JsonPatch) => Promise<number>;
  /**
   * Whether the API refused what was sent, so that a further change may put it right: the part is
   * then tried again with it.
   */
  readonly refused?: (error: unknown) => boolean;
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

export function createSaver({ editor, save, refused }: SaverOptions): Saver {
  const state = createStore<SaverState>()(() => ({ failures: {} }));
  const saving = new Set<string>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const seen = new Map<string, readonly JsonPatch[]>();
  let saved: ((part: string) => void) | null = null;

  const forgetFailure = (part: string) => {
    state.setState(({ failures }) => ({
      failures: Object.fromEntries(Object.entries(failures).filter(([key]) => key !== part)),
    }));
  };

  const cancelTimer = (part: string) => {
    clearTimeout(timers.get(part));
    timers.delete(part);
  };

  const flush = async (part: string): Promise<void> => {
    if (saving.has(part) || part in state.getState().failures) return;
    saving.add(part);
    // The last change there was when the request was sent.
    let last: JsonPatch | undefined;
    let again = false;
    try {
      for (;;) {
        const current = editor.getState().parts[part];
        if (current === undefined || current.unsaved.length === 0) break;
        // A run goes on: the rest is saved with what comes.
        if (timers.has(part)) return;
        const changes = nextChanges(current.unsaved);
        last = current.unsaved.at(-1);
        const version = await save(part, current.version, compressPatch(changes.flat()));
        editor.getState().saved(part, changes.length, version);
      }
      saved?.(part);
    } catch (error) {
      if (refused?.(error) === true && editor.getState().parts[part]?.unsaved.at(-1) !== last) {
        // Changed again meanwhile, which may have put it right.
        again = true;
      } else {
        state.setState(({ failures }) => ({ failures: { ...failures, [part]: error } }));
      }
    } finally {
      saving.delete(part);
    }
    if (again) await flush(part);
  };

  const onChange = () => {
    const { parts } = editor.getState();
    for (const [part, { unsaved, running }] of Object.entries(parts)) {
      const before = seen.get(part);
      if (before === unsaved) continue;
      seen.set(part, unsaved);
      // Only a change makes the last one another: an answer of the API takes the first ones away.
      if (unsaved.length === 0 || before?.at(-1) === unsaved.at(-1)) continue;
      cancelTimer(part);
      const { failures } = state.getState();
      if (part in failures && refused?.(failures[part]) === true) forgetFailure(part);
      if (running) {
        timers.set(
          part,
          setTimeout(() => {
            timers.delete(part);
            void flush(part);
          }, SAVE_DELAY_MS),
        );
      } else {
        void flush(part);
      }
    }
  };

  return {
    state,
    start(onSaved) {
      saved = onSaved;
      seen.clear();
      onChange();
      const unsubscribe = editor.subscribe(onChange);
      return () => {
        unsubscribe();
        for (const part of [...timers.keys()]) cancelTimer(part);
      };
    },
    retry(part) {
      forgetFailure(part);
      cancelTimer(part);
      void flush(part);
    },
  };
}

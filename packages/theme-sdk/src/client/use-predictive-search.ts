'use client';
// `usePredictiveSearch` (SFR-005; P3.7.3): suggestions for what a shopper is typing, asked of the
// store's own host once typing pauses. Themes render them; the SDK makes the request, since theme
// code makes no network calls (storefront §7). Earlier answers are kept for the page's lifetime,
// so typing back to a word shows its suggestions at once, and an answer to words the shopper has
// moved on from is never shown.
import { useEffect, useState } from 'react';

import {
  parseSuggestions,
  SUGGESTIONS_LIMIT_MAX,
  type Suggestions,
  suggestUrl,
} from './suggestions.ts';

export type PredictiveSearchState =
  | { readonly status: 'idle' }
  /** Asking; the suggestions of the words before, if any, to show meanwhile. */
  | { readonly status: 'loading'; readonly previous: Suggestions | null }
  | { readonly status: 'ready'; readonly suggestions: Suggestions }
  /** Search is unavailable for a moment, or the answer could not be read. */
  | { readonly status: 'unavailable' };

export interface PredictiveSearchOptions {
  /** Suggestions of each kind, 1 to 10; 4 by default. */
  readonly limit?: number;
  /** How many characters before asking; 2 by default. */
  readonly minLength?: number;
  /** How long typing must pause before asking, in milliseconds; 150 by default. */
  readonly delay?: number;
}

/** Answers by words and limit, for the page's lifetime; the oldest go first past this many. */
const KEPT_ANSWERS = 50;
const answers = new Map<string, Suggestions>();

function remember(key: string, suggestions: Suggestions): void {
  answers.set(key, suggestions);
  const oldest = answers.keys().next();
  if (answers.size > KEPT_ANSWERS && oldest.done !== true) answers.delete(oldest.value);
}

/** The words of an answer that could not be had; those that could are in `answers`. */
interface Failure {
  readonly key: string;
}

export function usePredictiveSearch(
  query: string,
  options: PredictiveSearchOptions = {},
): PredictiveSearchState {
  const { minLength = 2, delay = 150 } = options;
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 4)), SUGGESTIONS_LIMIT_MAX);
  const words = query.trim().replaceAll(/\s+/gu, ' ');
  const asking = words.length >= minLength;
  const key = `${String(limit)}|${words}`;
  const [failure, setFailure] = useState<Failure | null>(null);
  const [shown, setShown] = useState<Suggestions | null>(null);

  useEffect(() => {
    if (!asking || answers.has(key)) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const url = suggestUrl(words, limit, window.location.search);
      void (async () => {
        try {
          const response = await fetch(url, {
            signal: controller.signal,
            headers: { accept: 'application/json' },
          });
          const suggestions = response.ok ? parseSuggestions(await response.json()) : null;
          if (suggestions === null) {
            setFailure({ key });
            return;
          }
          remember(key, suggestions);
          setShown(suggestions);
        } catch {
          // Aborted because the words changed, or the network failed: only the latter is shown.
          if (!controller.signal.aborted) setFailure({ key });
        }
      })();
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [asking, key, words, limit, delay]);

  if (!asking) return { status: 'idle' };
  const kept = answers.get(key);
  if (kept !== undefined) return { status: 'ready', suggestions: kept };
  if (failure?.key === key) return { status: 'unavailable' };
  return { status: 'loading', previous: shown };
}

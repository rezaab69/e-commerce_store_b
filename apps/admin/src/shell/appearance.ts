// Light or dark (UX §9): what this browser was told, kept in it. Without a choice the admin is light;
// `system` follows the device, also when it changes at dusk. The tokens do the rest (`data-theme`).
import { useSyncExternalStore } from 'react';

export const APPEARANCES = ['light', 'dark', 'system'] as const;
export type Appearance = (typeof APPEARANCES)[number];

const KEY = 'sb.admin.appearance';

const isAppearance = (value: string | null): value is Appearance =>
  APPEARANCES.some((appearance) => appearance === value);

function kept(): Appearance {
  try {
    const value = localStorage.getItem(KEY);
    return isAppearance(value) ? value : 'light';
  } catch {
    // Storage may be disabled.
    return 'light';
  }
}

let current: Appearance = 'light';
const listeners = new Set<() => void>();

/** What the device prefers; `null` where nobody can ask it. */
const device = (): MediaQueryList | null =>
  typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

function apply(): void {
  const isDark = current === 'dark' || (current === 'system' && device()?.matches === true);
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
}

/** Called once, before the first page is drawn, so that it never changes its color in sight. */
export function startAppearance(): void {
  current = kept();
  apply();
  device()?.addEventListener('change', apply);
}

export function setAppearance(appearance: Appearance): void {
  current = appearance;
  apply();
  for (const listener of listeners) listener();
  try {
    localStorage.setItem(KEY, appearance);
  } catch {
    // It holds until the page is closed.
  }
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

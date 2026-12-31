// What jsdom lacks of a browser: modal dialogs and scrolling.
import { resetPageCart } from '@sb/theme-sdk/client';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';

import { resetWishes } from '../src/client/wishlist-store.ts';

export const fetchMock = vi.fn<typeof fetch>();
export const scrolled = vi.fn<(options: ScrollToOptions) => void>();

/** Gives every test of a file a page of its own. */
export function likeABrowser(): void {
  beforeEach(() => {
    resetPageCart();
    resetWishes();
    window.localStorage.clear();
    document.documentElement.lang = 'en';
    document.documentElement.dir = 'ltr';
    fetchMock.mockReset();
    scrolled.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    Element.prototype.scrollTo = scrolled as typeof Element.prototype.scrollTo;
    Element.prototype.scrollBy = scrolled as typeof Element.prototype.scrollBy;
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
}

/** Gives an element the sizes a browser would have measured. */
export function measured(
  element: Element,
  sizes: Partial<Record<'clientWidth' | 'scrollWidth' | 'scrollLeft', number>>,
): void {
  for (const [name, value] of Object.entries(sizes)) {
    Object.defineProperty(element, name, { configurable: true, value, writable: true });
  }
}

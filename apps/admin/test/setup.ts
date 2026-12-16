// Component tests run in jsdom, which has no layout: it lacks the observers and pointer and
// scrolling methods that Radix calls. These stand-ins do nothing, as nothing is laid out.
// packages/ui/test/setup.ts has the same; keep them alike.
import { cleanup, configure } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

// `findBy…` and `waitFor` give up after 1 s by default. A file's first screen loads its routes
// and data for the first time, which on a busy CI runner took longer (the products list, P2.6.1).
// A screen that never appears still fails, after 5 s.
configure({ asyncUtilTimeout: 5_000 });

const NOOP_METHODS = [
  'hasPointerCapture',
  'releasePointerCapture',
  'setPointerCapture',
  'scrollIntoView',
];

for (const name of NOOP_METHODS) {
  if (!(name in Element.prototype)) {
    Object.defineProperty(Element.prototype, name, {
      configurable: true,
      value: () => false,
    });
  }
}

// The router restores scrolling between pages; jsdom does not scroll.
Object.defineProperty(window, 'scrollTo', { configurable: true, value: () => undefined });

if (!('ResizeObserver' in globalThis)) {
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe(): void {
        // Nothing is laid out, so nothing ever resizes.
      }

      unobserve(): void {
        // See observe().
      }

      disconnect(): void {
        // See observe().
      }
    },
  });
}

// ProseMirror, under the rich-text editor, measures the text it edits; nothing is laid out here.
const NO_RECTS = (): unknown => Object.assign([], { item: () => null });
const NO_RECT = (): DOMRect => new DOMRect(0, 0, 0, 0);
for (const prototype of [Element.prototype, Range.prototype]) {
  if (!('getClientRects' in prototype)) {
    Object.defineProperty(prototype, 'getClientRects', { configurable: true, value: NO_RECTS });
  }
}
if (!('getBoundingClientRect' in Range.prototype)) {
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
    configurable: true,
    value: NO_RECT,
  });
}
if (!('elementFromPoint' in document)) {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null });
}

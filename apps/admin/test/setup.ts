// Component tests run in jsdom, which has no layout: it lacks the observers and pointer and
// scrolling methods that Radix calls. These stand-ins do nothing, as nothing is laid out.
// packages/ui/test/setup.ts has the same; keep them alike.
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
});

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

// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Entrances } from './entrances.tsx';

let reduced = false;
let intersect: (entries: { target: Element; isIntersecting: boolean }[]) => void = () => undefined;
const waiting = () => [...document.querySelectorAll('[data-sb-wait]')].map(({ id }) => id);
const element = (id: string) => document.getElementById(id)!;

beforeEach(() => {
  reduced = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      constructor(callback: typeof intersect) {
        intersect = callback;
      }
    },
  );
  document.body.innerHTML =
    '<p class="in" id="top" data-y="0"></p><p class="in" id="low" data-y="5000"><a id="link" href="/">x</a></p>';
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { top: Number(this.getAttribute('data-y')) } as DOMRect;
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const start = () =>
  render(<Entrances selectors={['.in', '.none']} />, { container: document.createElement('div') });

describe('entering when scrolled to (ADR-031)', () => {
  it('holds back only what is out of sight, until it is not', () => {
    start();
    expect(waiting()).toEqual(['low']);
    intersect([{ target: element('low'), isIntersecting: false }]);
    expect(waiting()).toEqual(['low']);
    intersect([{ target: element('low'), isIntersecting: true }]);
    expect(waiting()).toEqual([]);
  });

  it('finds what streamed in later', () => {
    start();
    document.body.insertAdjacentHTML('beforeend', '<p class="in" id="late" data-y="9000"></p>');
    window.dispatchEvent(new Event('load'));
    expect(waiting()).toEqual(['low', 'late']);
  });

  it('shows what gets focus, and everything on paper', () => {
    start();
    element('link').focus();
    expect(waiting()).toEqual([]);
    cleanup();
    start();
    window.dispatchEvent(new Event('beforeprint'));
    expect(waiting()).toEqual([]);
  });

  it('leaves nothing hidden when it stops, or when less motion is asked for', () => {
    const { unmount } = start();
    unmount();
    expect(waiting()).toEqual([]);
    reduced = true;
    start();
    expect(waiting()).toEqual([]);
  });
});

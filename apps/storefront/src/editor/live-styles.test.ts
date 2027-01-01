// @vitest-environment jsdom
import { s } from '@sb/theme-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLiveStyles, type LiveStyles } from './live-styles.ts';

const HERO = { template: 'index', sectionId: 'hero', blockId: null };
const TITLE = { ...HERO, blockId: 'title' };
let live: LiveStyles;
const shown = () => [...document.head.querySelectorAll('style')].map((it) => it.textContent);
const server = (block: string) =>
  document.querySelector<HTMLStyleElement>(`style[data-sb-css="${block}"]`)!;

beforeEach(() => {
  document.body.innerHTML = `<div id="hero"><style data-sb-css="">a{}</style><style data-sb-css="title">b{}</style></div>`;
  live = createLiveStyles(
    window,
    { accent: s.color({ label: 'Accent' }), note: s.text({ label: 'Note' }) },
    ({ sectionId }) => document.getElementById(sectionId),
  );
});
afterEach(() => {
  live.stop();
});

describe('styles shown ahead of the server (ADR-031)', () => {
  it('take the place of the server’s for the same element', () => {
    live.show(HERO, { base: { color: 'theme:accent', gap: 'wide' } });
    expect(shown()).toEqual([expect.stringContaining('{color:var(--sb-accent)}')]);
    expect([server('').disabled, server('title').disabled]).toEqual([true, false]);
    live.show(HERO, { base: { gap: '3px' } });
    expect(shown()).toEqual([expect.stringContaining('{gap:3px}')]);
    // None at all is shown too.
    live.show(TITLE, null);
    expect(server('title').disabled).toBe(true);
    live.show({ ...HERO, sectionId: 'gone' }, { base: { gap: '1px' } });
    expect(shown()).toHaveLength(3);
  });

  it('stay out of the way of one that React writes again', async () => {
    live.show(HERO, { base: { gap: '3px' } });
    server('').replaceWith(Object.assign(document.createElement('style'), { textContent: 'c{}' }));
    document.querySelector('#hero style')?.setAttribute('data-sb-css', '');
    document.querySelector('#hero')?.append(document.createElement('p'));
    await Promise.resolve();
    expect(server('').disabled).toBe(true);
  });

  it('end when the page has been rendered with them, but not newer ones', () => {
    live.show(HERO, { base: { gap: '3px' } });
    live.refreshing();
    live.show(TITLE, { base: { gap: '4px' } });
    live.refreshed();
    expect(shown()).toEqual([expect.stringContaining('gap:4px')]);
    expect([server('').disabled, server('title').disabled]).toEqual([false, true]);
    live.stop();
    expect(shown()).toEqual([]);
    expect(server('title').disabled).toBe(false);
  });
});

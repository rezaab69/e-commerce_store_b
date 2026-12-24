// @vitest-environment jsdom
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { s } from '@sb/theme-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLiveValues, type LiveValues, type Patch } from './live-values.ts';

const HERO: PreviewTarget = { template: 'index', sectionId: 'hero', blockId: null };
const SCHEMA = {
  colorAccent: s.color({ label: 'Accent', default: '#0000ff' }),
  radius: s.range({ label: 'Radius', min: 0, max: 24, unit: 'px', default: 6 }),
  tint: s.color({ label: 'Tint' }),
  fontBody: s.font({ label: 'Font', default: 'inter' }),
  notice: s.text({ label: 'Notice' }),
};

let live: LiveValues;

const text = (value: string, setting = 'heading', target = HERO): Patch => ({
  target,
  setting,
  format: 'text',
  value,
});
const find = (selector: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`No ${selector}`);
  return found;
};
/** Mutation observers run once the script that changed the page has. */
const settled = () => Promise.resolve();
/** React writes a text it renders into the text node that is there. */
const react = (selector: string, value: string) => {
  const { firstChild } = find(selector);
  if (firstChild === null) throw new Error(`Nothing in ${selector}`);
  firstChild.nodeValue = value;
};
const variables = () => [...document.head.querySelectorAll('style')].map((it) => it.textContent);

beforeEach(() => {
  document.body.innerHTML = `
    <section id="hero" data-scheme="inverse" onclick="" data-sb-setting-attributes="data-scheme=colorScheme onclick=heading data-sb-section-id=heading">
      <h2 data-sb-setting="heading">Old</h2>
      <div id="body" data-sb-setting="body"><p>Old text</p></div>
      <p id="block" data-block="one" data-sb-setting="heading">Block</p>
    </section>`;
  live = createLiveValues({
    view: window,
    schema: SCHEMA,
    targetOf: (element) =>
      element.closest('#hero') === null
        ? null
        : { ...HERO, blockId: element.closest<HTMLElement>('[data-block]')?.dataset.block ?? null },
  });
});

afterEach(() => {
  live.stop();
});

describe('values shown ahead of the server (P5.3.3)', () => {
  it('shows text, formatted text and attributes where the theme marked them', () => {
    live.patch(text('<b>New</b>'));
    expect(find('h2').textContent).toBe('<b>New</b>');
    expect(find('#block').textContent).toBe('Block');
    live.patch(text('In the block', 'heading', { ...HERO, blockId: 'one' }));
    expect(find('#block').textContent).toBe('In the block');

    live.patch({ ...text('<p>New <b>text</b><script>x()</script></p>', 'body'), format: 'html' });
    expect(find('#body').innerHTML).toBe('<p>New <b>text</b></p>');

    live.patch(text('accent', 'colorScheme'));
    expect(find('#hero').dataset.scheme).toBe('accent');
    // Neither a handler nor the editor's own marks, whatever a mark says.
    expect(find('#hero').getAttribute('onclick')).toBe('');
    expect(find('#hero').hasAttribute('data-sb-section-id')).toBe(false);
  });

  it('keeps the last value while an older rendering arrives', async () => {
    live.patch(text('ab'));
    live.patch(text('accent', 'colorScheme'));
    live.refreshing();
    live.patch(text('abc'));
    react('h2', 'ab');
    find('#hero').dataset.scheme = 'accent';
    await settled();
    expect(find('h2').textContent).toBe('abc');

    live.refreshed();
    expect(find('h2').textContent).toBe('abc');
    expect(find('#hero').dataset.scheme).toBe('accent');
    // Released with that rendering: another value is React's to show.
    find('#hero').dataset.scheme = 'surface';
    await settled();
    expect(find('#hero').dataset.scheme).toBe('surface');
  });

  it('ends with exactly what the server made of it', async () => {
    live.patch(text('  New '));
    live.refreshing();
    react('h2', 'New');
    await settled();
    live.refreshed();
    expect(find('h2').textContent).toBe('New');

    // Changed and changed back: React has nothing to write, and the page is as it was.
    live.patch(text('Other'));
    live.patch(text('dark', 'colorScheme'));
    live.refreshing();
    live.refreshed();
    expect(find('h2').textContent).toBe('New');
    expect(find('#hero').dataset.scheme).toBe('inverse');
  });

  it('shows it in what a rendering adds, and forgets what it removes', async () => {
    live.patch(text('New'));
    const added = document.createElement('h3');
    added.dataset.sbSetting = 'heading';
    added.textContent = 'Old';
    find('h2').replaceWith(added);
    await settled();
    expect(find('h3').textContent).toBe('New');
    live.refreshing();
    live.refreshed();
    expect(find('h3').textContent).toBe('Old');
  });

  it('puts the theme’s style variables above the page’s, until it is rendered with them', () => {
    live.setThemeVars({ colorAccent: '#ff0000', radius: 12, tint: null });
    expect(variables()).toEqual([
      ':root{--sb-color-accent:#ff0000 !important;--sb-radius:12px !important;--sb-tint:initial !important}',
    ]);
    live.refreshing();
    live.setThemeVars({ radius: 14 });
    live.refreshed();
    expect(variables()).toEqual([':root{--sb-radius:14px !important}']);
    live.refreshing();
    live.refreshed();
    expect(variables()).toEqual([]);
  });

  it('puts nothing else in a style', () => {
    live.setThemeVars({ fontBody: 'lora', notice: 'x', constructor: 1, unknown: '#ffffff' });
    expect(variables()).toEqual([]);
    live.setThemeVars({ colorAccent: 'red}body{display:none' });
    expect(variables()).toEqual([':root{--sb-color-accent:initial !important}']);
  });
});

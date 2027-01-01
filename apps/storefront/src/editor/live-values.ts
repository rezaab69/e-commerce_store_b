// Values the editor shows in the preview ahead of the server (storefront §12.3; P5.3.3): text and
// formatted text in the elements the theme marked with `editable`, `data-*` attributes marked with
// `editableAttributes`, and the theme's style variables.
//
// Each value is held until the page has been rendered with it: a rendering that began before the
// last change carries an older value, and is corrected before the browser paints. Then the page is
// what the server made of it, to the letter: what React believes an element holds is remembered
// while something else is shown, and put back in the end.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import type { SettingsManifest } from '@sb/theme-sdk/document';
import { styleValue, variableName } from '@sb/theme-sdk/runtime';

import { richTextNodes } from './rich-text.ts';

export interface Patch {
  readonly target: PreviewTarget;
  readonly setting: string;
  readonly format: 'text' | 'html';
  readonly value: string;
}

export interface LiveValues {
  /** Shows a setting's new value where the theme marked it. */
  patch(change: Patch): void;
  /** Shows new values of the theme's settings that its styles read. */
  setThemeVars(settings: Readonly<Record<string, unknown>>): void;
  /** Leaves the page to what is typed in it until `resume`; what is set meanwhile shows then. */
  pause(): void;
  resume(): void;
  /** The page is about to be rendered again with everything shown so far. */
  refreshing(): void;
  /** It has been. */
  refreshed(): void;
  stop(): void;
}

export interface LiveValuesOptions {
  readonly view: Window & typeof globalThis;
  /** The theme's global settings: which of them are variables, and in which unit. */
  readonly schema: SettingsManifest;
  /** The section or block an element is in. */
  readonly targetOf: (element: Element) => PreviewTarget | null;
}

/** Only these attributes are ever written, so that no mark can turn into a link or a script. */
const DATA_ATTRIBUTE = /^data-(?!sb-)[a-z0-9]+(?:-[a-z0-9]+)*$/;
// Names from the SDK's `EDITOR_ATTRIBUTES`, whose entry point for the server would load with them.
const CONTENT = 'data-sb-setting';
const ATTRIBUTES = 'data-sb-setting-attributes';

/** A held value, and the turn it was set in. */
interface Held<T> {
  readonly value: T;
  readonly turn: number;
}

const keyOf = ({ template, sectionId, blockId }: PreviewTarget, setting: string): string =>
  JSON.stringify([template, sectionId, blockId, setting]);

export function createLiveValues({ view, schema, targetOf }: LiveValuesOptions): LiveValues {
  const { document } = view;
  const patches = new Map<string, Held<Patch>>();
  const variables = new Map<string, Held<string>>();
  /** What React last put in an element that shows something else now. */
  const contents = new Map<Element, readonly Node[]>();
  const attributes = new Map<Element, Map<string, string | null>>();
  let sheet: HTMLStyleElement | null = null;
  let turn = 0;
  let refreshTurn = 0;
  let paused = false;

  /** The value held for `setting` of the element or block that `element` is in. */
  const heldFor = (element: Element, setting: string): Patch | null => {
    const target = targetOf(element);
    return target === null ? null : (patches.get(keyOf(target, setting))?.value ?? null);
  };

  const showContent = (element: Element) => {
    const held = heldFor(element, element.getAttribute(CONTENT) ?? '');
    const own = contents.get(element);
    if (held !== null) {
      if (own === undefined) {
        contents.set(
          element,
          [...element.childNodes].map((node) => node.cloneNode(true)),
        );
      }
      if (held.format === 'html') element.replaceChildren(richTextNodes(held.value, document));
      else element.replaceChildren(document.createTextNode(held.value));
    } else if (own !== undefined) {
      contents.delete(element);
      element.replaceChildren(...own);
    }
  };

  const showAttributes = (element: Element) => {
    const own = attributes.get(element) ?? new Map<string, string | null>();
    const marks = element.getAttribute(ATTRIBUTES) ?? '';
    for (const mark of marks.split(' ')) {
      const [name = '', setting = ''] = mark.split('=');
      if (!DATA_ATTRIBUTE.test(name)) continue;
      const held = heldFor(element, setting);
      if (held !== null) {
        if (!own.has(name)) own.set(name, element.getAttribute(name));
        element.setAttribute(name, held.value);
      } else if (own.has(name)) {
        const before = own.get(name) ?? null;
        own.delete(name);
        if (before === null) element.removeAttribute(name);
        else element.setAttribute(name, before);
      }
    }
    if (own.size === 0) attributes.delete(element);
    else attributes.set(element, own);
  };

  /** What React changed: an element it wrote to holds what React believes from then on. */
  const absorb = (records: readonly MutationRecord[]) => {
    for (const { type, target, attributeName } of records) {
      if (type === 'attributes') {
        if (attributeName !== null) attributes.get(target as Element)?.delete(attributeName);
        continue;
      }
      for (const element of contents.keys()) {
        if (element.contains(target)) contents.delete(element);
      }
    }
    for (const element of [...contents.keys(), ...attributes.keys()]) {
      if (element.isConnected) continue;
      contents.delete(element);
      attributes.delete(element);
    }
  };

  const show = () => {
    if (paused) return;
    absorb(changed.takeRecords());
    for (const element of document.querySelectorAll(`[${CONTENT}]`)) showContent(element);
    for (const element of document.querySelectorAll(`[${ATTRIBUTES}]`)) showAttributes(element);
    // What was written just now is no change of React's.
    changed.takeRecords();
  };

  // Runs before the browser paints what React changed.
  const changed = new view.MutationObserver((records) => {
    if (paused) return;
    if (patches.size === 0 && contents.size === 0 && attributes.size === 0) return;
    absorb(records);
    show();
  });
  changed.observe(document.body, {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
  });

  const showVariables = () => {
    if (variables.size === 0) {
      sheet?.remove();
      sheet = null;
      return;
    }
    if (sheet === null) {
      sheet = document.createElement('style');
      document.head.append(sheet);
    }
    // Above the page's own, which are in the root element's `style`. The values are safe in a
    // declaration (`styleValue`).
    const declarations = [...variables].map(([name, { value }]) => `${name}:${value} !important`);
    sheet.textContent = `:root{${declarations.join(';')}}`;
  };

  const releaseUntil = (last: number) => {
    for (const [key, held] of patches) if (held.turn <= last) patches.delete(key);
    for (const [name, held] of variables) if (held.turn <= last) variables.delete(name);
  };

  return {
    patch(change) {
      turn += 1;
      patches.set(keyOf(change.target, change.setting), { value: change, turn });
      show();
    },
    setThemeVars(settings) {
      turn += 1;
      for (const [key, setting] of Object.entries(settings)) {
        const descriptor = Object.hasOwn(schema, key) ? schema[key] : undefined;
        const value = descriptor === undefined ? undefined : styleValue(descriptor, setting);
        // Without a value, what the theme's styles say for a variable that is not there.
        if (value !== undefined)
          variables.set(variableName(key), { value: value ?? 'initial', turn });
      }
      showVariables();
    },
    pause() {
      paused = true;
    },
    resume() {
      // What was typed is no change of React's.
      changed.takeRecords();
      paused = false;
      show();
    },
    refreshing() {
      refreshTurn = turn;
    },
    refreshed() {
      releaseUntil(refreshTurn);
      show();
      showVariables();
    },
    stop() {
      changed.disconnect();
      sheet?.remove();
    },
  };
}

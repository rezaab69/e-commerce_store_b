// The bridge runtime (storefront §12.1, §12.2; P5.1.4): in a preview framed by the admin's editor,
// outlines what is hovered and selected, tells the editor what was clicked and which page is
// shown, and does what the editor asks. It listens only to its parent window, at the admin's
// origin, and speaks only to that origin. What the editor changes shows at once where it can
// (`live-values.ts`, `live-styles.ts`), and the server's rendering follows. The canvas (P5-WP11)
// rests on it too: it tells where the selected element is, for the handles the editor draws, finds
// where what is dragged would go, lets texts be edited in place and passes the editor's keys on.
import {
  bridgeMessage,
  type EditorMessage,
  type Geometry,
  type PressedKey,
  type PreviewMessage,
  type PreviewTarget,
  readEditorMessage,
} from '@sb/contracts/editor-bridge';
import type { SettingsManifest } from '@sb/theme-sdk/document';

import { type Box, type DragInto, findPlace } from './drop-places.ts';
import { createLiveStyles } from './live-styles.ts';
import { createLiveValues } from './live-values.ts';
import { startTextEditing, type TextEditing } from './text-editing.ts';

// The SDK's `PREVIEW_PARAMETER`, whose entry point for the server would load with it here.
const PREVIEW_PARAMETER = 'preview';
const SECTION = '[data-sb-section-id][data-sb-template]';
const BLOCK = '[data-sb-block-id]';
const FAILED = '[data-sb-section-error]';
const MARKED = '[data-sb-setting]';
const WAITING = 'data-sb-wait';
/** How close to the edge of the screen a drag scrolls the page, and how far each time. */
const SCROLL_EDGE = 60;
const SCROLL_STEP = 14;

export interface Bridge {
  /** Tells the editor which page is shown: the handshake first, later that it is another. */
  announce(): void;
  /** The page has been rendered again, as `refresh` asked. */
  refreshed(): void;
  stop(): void;
}

export interface BridgeOptions {
  readonly view: Window & typeof globalThis;
  readonly adminOrigin: string;
  /** The theme's global settings, for the style variables they are. */
  readonly schema: SettingsManifest;
  /** Renders the page again from the server, in place. */
  readonly refresh: () => void;
}

/** The section or block that `element` is in. */
function targetOf(element: Element): PreviewTarget | null {
  const section = element.closest<HTMLElement>(SECTION);
  const { sbTemplate: template, sbSectionId: sectionId } = section?.dataset ?? {};
  if (template === undefined || sectionId === undefined) return null;
  const block = element.closest<HTMLElement>(BLOCK);
  return { template, sectionId, blockId: block?.dataset.sbBlockId ?? null };
}

function sameTarget(a: PreviewTarget | null, b: PreviewTarget | null): boolean {
  return a?.template === b?.template && a?.sectionId === b?.sectionId && a?.blockId === b?.blockId;
}

/** The element of a target: its block, or its section when the block is not on the page. */
function elementOf(document: Document, target: PreviewTarget | null): Element | null {
  if (target === null) return null;
  const section = sectionElement(document, target);
  if (section === null) return null;
  const block = [...section.querySelectorAll<HTMLElement>(BLOCK)].find(
    ({ dataset }) => dataset.sbBlockId === target.blockId,
  );
  return block ?? section;
}

function sectionElement(document: Document, target: PreviewTarget): HTMLElement | null {
  return (
    [...document.querySelectorAll<HTMLElement>(SECTION)].find(
      ({ dataset }) =>
        dataset.sbTemplate === target.template && dataset.sbSectionId === target.sectionId,
    ) ?? null
  );
}

/**
 * The box of an element on the screen. The frame of a section may have none of its own, such as
 * one with `display: contents`: then what the section renders in it.
 */
function boxOf(element: Element): DOMRect {
  const box = element.getBoundingClientRect();
  if (box.width > 0 || box.height > 0) return box;
  const own = [...element.children].find((child) => child.localName !== 'style');
  return own === undefined ? box : own.getBoundingClientRect();
}

interface Measured {
  readonly within: string;
  readonly width: number;
}
const measured = new WeakMap<Element, Measured>();

/**
 * How wide 100% is for an element of a grid: its cells, which only the browser knows. The element
 * is as wide for a moment that nobody sees, and measured again only once its grid is another.
 */
function cellWidth(element: HTMLElement, within: string): number {
  const known = measured.get(element);
  if (known?.within === within) return known.width;
  const { style } = element;
  const { inlineSize, maxInlineSize, transition } = style;
  Object.assign(style, { transition: 'none', inlineSize: '100%', maxInlineSize: 'none' });
  const width = element.offsetWidth;
  Object.assign(style, { inlineSize, maxInlineSize });
  // Read, so that going back is not animated either.
  element.getBoundingClientRect();
  style.transition = transition;
  measured.set(element, { within, width });
  return width;
}

function geometryOf(
  view: Window & typeof globalThis,
  target: PreviewTarget,
  element: Element,
): Geometry {
  const { left: x, top: y, width, height } = boxOf(element);
  const parent = element.parentElement ?? element;
  const { paddingLeft, paddingRight, direction, display, gridTemplateColumns } =
    view.getComputedStyle(parent);
  const padding = (Number.parseFloat(paddingLeft) || 0) + (Number.parseFloat(paddingRight) || 0);
  const content = Math.max(0, parent.clientWidth - padding);
  const inGrid = display.endsWith('grid') && target.blockId !== null;
  const around =
    inGrid && element instanceof view.HTMLElement
      ? cellWidth(
          element,
          [
            ...[content, gridTemplateColumns, parent.childElementCount, view.innerWidth],
            view.getComputedStyle(element).gridColumnEnd,
          ].join(' '),
        )
      : content;
  const marked = [element, ...element.querySelectorAll(MARKED)].flatMap((it) => {
    const setting = it instanceof view.HTMLElement ? it.dataset.sbSetting : undefined;
    return setting !== undefined && targetOf(it)?.blockId === target.blockId ? [setting] : [];
  });
  return {
    ...{ target, x, y, width, height, around },
    rtl: direction === 'rtl',
    marked: [...new Set(marked)].slice(0, 100),
  };
}

/** Shortcuts of the editor that work while the preview has the keys. */
function shortcutOf(event: KeyboardEvent): PressedKey | null {
  const command = event.ctrlKey !== event.metaKey;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const pressed = { key, command, shift: event.shiftKey, alt: event.altKey };
  if (command) return !event.altKey && 'zycxvd'.includes(key) && key.length === 1 ? pressed : null;
  if (event.altKey) return key === 'ArrowUp' || key === 'ArrowDown' ? pressed : null;
  return key === 'Delete' || key === 'Backspace' || key === 'Escape' || key === '?'
    ? pressed
    : null;
}

const TYPED = 'input, textarea, select, [contenteditable]';

type OutlineKind = 'hover' | 'selected' | 'other' | 'drop';

/** An outline over the page: no part of it, so that no theme's layout changes or hides it. */
function outline(document: Document, kind: OutlineKind): HTMLElement {
  const box = document.createElement('div');
  box.dataset.sbOutline = kind;
  box.setAttribute('aria-hidden', 'true');
  box.hidden = true;
  Object.assign(box.style, {
    position: 'fixed',
    boxSizing: 'border-box',
    pointerEvents: 'none',
    zIndex: '2147483647',
    border: kind === 'selected' || kind === 'other' ? '2px solid #2563eb' : '2px dashed #2563eb',
    ...(kind === 'drop' ? { border: '0', background: '#2563eb', borderRadius: '2px' } : {}),
    // Seen on a blue page too.
    boxShadow: '0 0 0 1px #ffffff, inset 0 0 0 1px #ffffff',
  });
  document.documentElement.append(box);
  return box;
}

function place(box: HTMLElement, element: Element | null): void {
  placeAt(box, element === null ? null : boxOf(element));
}

function placeAt(box: HTMLElement, at: Box | null): void {
  box.toggleAttribute('hidden', at === null);
  if (at === null) return;
  const { left, top, width, height } = at;
  Object.assign(box.style, {
    left: `${String(left)}px`,
    top: `${String(top)}px`,
    width: `${String(width)}px`,
    height: `${String(height)}px`,
  });
}

/** Starts the bridge; `null` when the page is in no frame, as from a shared preview link. */
export function startBridge({ view, adminOrigin, schema, refresh }: BridgeOptions): Bridge | null {
  if (view.parent === view) return null;
  const { document } = view;
  const hoverBox = outline(document, 'hover');
  const selectedBox = outline(document, 'selected');
  const dropBox = outline(document, 'drop');
  /** One for each that is chosen beside the selected one. */
  let otherBoxes: readonly (readonly [PreviewTarget, HTMLElement])[] = [];
  let selected: PreviewTarget | null = null;
  let hovered: PreviewTarget | null = null;
  let greeted = false;
  let toAnnounce = false;
  // Selected before it is on the page, as what was just added is: shown once it is there.
  let toReveal = false;
  let frame: number | null = null;
  let failed: readonly PreviewTarget[] = [];
  const live = createLiveValues({ view, schema, targetOf });
  const styles = createLiveStyles(view, schema, (target) => sectionElement(document, target));
  let geometry = 'null';
  let editing: TextEditing | null = null;
  // The page is rendered again only once a text is no longer edited in it.
  let refreshLater = false;
  let drag: { readonly into: DragInto; readonly x: number; readonly y: number } | null = null;
  let dropPlace = 'null';

  const send = (message: PreviewMessage) => {
    view.parent.postMessage(bridgeMessage(message), adminOrigin);
  };

  /** The page as the editor knows it: its address without the token, and its template. */
  const announceNow = () => {
    const template =
      document.querySelector<HTMLElement>('main[data-sb-template]')?.dataset.sbTemplate;
    // A page not found is rendered in the browser, a moment later.
    if (template === undefined) return;
    toAnnounce = false;
    const url = new URL(view.location.href);
    url.searchParams.delete(PREVIEW_PARAMETER);
    send({
      type: greeted ? 'navigated' : 'ready',
      path: `${url.pathname}${url.search}`,
      template,
    });
    greeted = true;
  };

  /** Tells the editor which sections cannot be shown, when that changes. */
  const reportFailures = () => {
    const now = [...document.querySelectorAll(FAILED)].flatMap((element) => {
      const target = targetOf(element);
      return target === null ? [] : [target];
    });
    if (now.length === failed.length && now.every((it, i) => sameTarget(it, failed[i] ?? null))) {
      return;
    }
    failed = now;
    send({ type: 'section-error', targets: now });
  };

  const reportGeometry = (element: Element | null) => {
    if (!greeted) return;
    const now = selected === null || element === null ? null : geometryOf(view, selected, element);
    const text = JSON.stringify(now);
    if (text === geometry) return;
    geometry = text;
    send({ type: 'geometry', geometry: now });
  };

  const draw = () => {
    frame = null;
    if (toAnnounce) announceNow();
    if (greeted) reportFailures();
    const element = elementOf(document, selected);
    if (toReveal && element !== null) {
      toReveal = false;
      element.scrollIntoView({ block: 'nearest' });
    }
    place(selectedBox, element);
    for (const [target, box] of otherBoxes) place(box, elementOf(document, target));
    reportGeometry(element);
    place(hoverBox, sameTarget(hovered, selected) ? null : elementOf(document, hovered));
  };
  const redraw = () => {
    frame ??= view.requestAnimationFrame(draw);
  };

  const renderAgain = () => {
    if (editing !== null) {
      refreshLater = true;
      return;
    }
    live.refreshing();
    styles.refreshing();
    refresh();
  };

  const choose = (target: PreviewTarget | null, others: readonly PreviewTarget[]) => {
    selected = target;
    for (const [, box] of otherBoxes) box.remove();
    otherBoxes = others.map((other) => [other, outline(document, 'other')] as const);
  };

  /** Starts editing a text the theme marked, unless the page shows it nowhere. */
  const edit = (request: Extract<EditorMessage, { readonly type: 'edit' }>) => {
    editing?.finish();
    const { target, setting } = request;
    const element = [
      ...(sectionElement(document, target)?.querySelectorAll<HTMLElement>(MARKED) ?? []),
    ].find((it) => it.dataset.sbSetting === setting && targetOf(it)?.blockId === target.blockId);
    if (element === undefined) return;
    const patch = { target, setting, format: 'text' } as const;
    // Shown first, so that what React put there is remembered.
    live.patch({ ...patch, value: request.value });
    live.pause();
    editing = startTextEditing(element, request, (value, done) => {
      send({ type: 'edited', target, setting, value, done });
      if (!done) return;
      editing = null;
      live.patch({ ...patch, value });
      live.resume();
      if (refreshLater) {
        refreshLater = false;
        renderAgain();
      }
      redraw();
    });
  };

  const replay = (target: PreviewTarget) => {
    const element = elementOf(document, target);
    // For a section, what it renders has the animation, not its frame.
    const own =
      target.blockId === null
        ? [...(element?.children ?? [])].find((child) => child.localName !== 'style')
        : element;
    if (!(own instanceof view.HTMLElement)) return;
    own.setAttribute(WAITING, '');
    // Read, so that the browser sees it without its animation before it has it again.
    own.getBoundingClientRect();
    own.removeAttribute(WAITING);
  };

  const places = {
    sections: () =>
      [...document.querySelectorAll<HTMLElement>(SECTION)].flatMap((element) => {
        const target = targetOf(element);
        return target === null
          ? []
          : [{ target: { ...target, blockId: null }, box: boxOf(element) }];
      }),
    blocks: (section: PreviewTarget) =>
      [...(sectionElement(document, section)?.querySelectorAll<HTMLElement>(BLOCK) ?? [])].map(
        (element) => ({
          target: { ...section, blockId: element.dataset.sbBlockId ?? null },
          box: boxOf(element),
        }),
      ),
    empty: (template: string) =>
      [...document.querySelectorAll<HTMLElement>('main[data-sb-template]')]
        .find(({ dataset }) => dataset.sbTemplate === template)
        ?.getBoundingClientRect() ?? null,
    get rtl() {
      return view.getComputedStyle(document.documentElement).direction === 'rtl';
    },
  };

  /** Follows a drag until it ends, scrolling while it stays at the edge of the screen. */
  const followDrag = () => {
    if (drag === null) return;
    const { x, y, into } = drag;
    const found = findPlace(places, into, x, y);
    placeAt(dropBox, found?.line ?? null);
    const text = JSON.stringify(found?.place ?? null);
    if (text !== dropPlace) {
      dropPlace = text;
      send({ type: 'drop-place', place: found?.place ?? null });
    }
    const by =
      y < SCROLL_EDGE ? -SCROLL_STEP : y > view.innerHeight - SCROLL_EDGE ? SCROLL_STEP : 0;
    if (by !== 0) {
      view.scrollBy({ top: by, behavior: 'instant' });
      view.requestAnimationFrame(followDrag);
    }
  };

  const navigate = (path: string) => {
    const here = new URL(view.location.href);
    const url = new URL(path, here.origin);
    if (url.origin !== here.origin) return;
    const preview = here.searchParams.get(PREVIEW_PARAMETER);
    if (preview !== null) url.searchParams.set(PREVIEW_PARAMETER, preview);
    if (url.href === here.href) renderAgain();
    else view.location.assign(url.href);
  };

  const obey = (message: EditorMessage) => {
    switch (message.type) {
      case 'select':
        choose(message.target, message.others ?? []);
        toReveal = true;
        redraw();
        break;
      case 'style':
        styles.show(message.target, message.style);
        redraw();
        break;
      case 'replay':
        replay(message.target);
        break;
      case 'edit':
        edit(message);
        break;
      case 'drag-over':
        drag = message;
        followDrag();
        break;
      case 'drag-end':
        drag = null;
        dropPlace = 'null';
        placeAt(dropBox, null);
        break;
      case 'navigate':
        navigate(message.path);
        break;
      case 'refresh':
        renderAgain();
        break;
      case 'patch':
        live.patch(message);
        break;
      case 'set-theme-vars':
        live.setThemeVars(message.settings);
        break;
    }
  };

  const onMessage = (event: MessageEvent) => {
    if (event.origin !== adminOrigin || event.source !== view.parent) return;
    const message = readEditorMessage(event.data);
    if (message !== null) obey(message);
  };

  // The first click on an element selects it and does nothing else; on what is selected already, a
  // click does what it does in the store, so links can be followed. A key press on a link or a
  // button (a click without a pointer, `detail` 0) always does.
  const onClick = (event: MouseEvent) => {
    if (event.detail === 0 || !(event.target instanceof view.Element)) return;
    const target = targetOf(event.target);
    if (target === null) return;
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (editing?.element.contains(event.target) === true) {
      stop();
      return;
    }
    if (event.shiftKey || event.ctrlKey || event.metaKey) {
      stop();
      // The editor knows what is chosen, and answers with it.
      send({ type: 'selected', target, additive: true });
      return;
    }
    if (sameTarget(target, selected) && otherBoxes.length === 0) {
      // The second click of a double one on a text is for editing it.
      if (event.detail > 1 && event.target.closest(MARKED) !== null) stop();
      return;
    }
    stop();
    choose(target, []);
    toReveal = false;
    send({ type: 'selected', target });
    redraw();
  };
  const onDoubleClick = (event: MouseEvent) => {
    if (!(event.target instanceof view.Element)) return;
    const marked = event.target.closest<HTMLElement>(MARKED);
    const setting = marked?.dataset.sbSetting;
    const target = marked === null ? null : targetOf(marked);
    if (setting === undefined || target === null) return;
    if (marked === null || editing?.element === marked) return;
    event.preventDefault();
    send({ type: 'edit-asked', target, setting });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (event.target instanceof view.Element && event.target.closest(TYPED) !== null) return;
    const pressed = shortcutOf(event);
    if (pressed === null) return;
    // Text that is marked on the page is copied as anywhere.
    if (pressed.command && pressed.key === 'c' && document.getSelection()?.isCollapsed === false) {
      return;
    }
    event.preventDefault();
    send({ type: 'key', pressed });
  };
  const onPointerMove = (event: PointerEvent) => {
    const target = event.target instanceof view.Element ? targetOf(event.target) : null;
    if (sameTarget(target, hovered)) return;
    hovered = target;
    redraw();
  };
  const onPointerLeave = () => {
    hovered = null;
    redraw();
  };

  // What moves an element: scrolling, a new width, and new content, as after a refresh.
  const resized = new view.ResizeObserver(redraw);
  const changed = new view.MutationObserver(redraw);
  resized.observe(document.body);
  changed.observe(document.body, { childList: true, subtree: true });
  const stopping = new view.AbortController();
  const { signal } = stopping;
  view.addEventListener('message', onMessage, { signal });
  view.addEventListener('click', onClick, { capture: true, signal });
  view.addEventListener('dblclick', onDoubleClick, { capture: true, signal });
  view.addEventListener('keydown', onKeyDown, { signal });
  view.addEventListener('pointermove', onPointerMove, { passive: true, signal });
  document.documentElement.addEventListener('pointerleave', onPointerLeave, { signal });
  view.addEventListener('scroll', redraw, { capture: true, passive: true, signal });
  view.addEventListener('resize', redraw, { signal });

  return {
    announce() {
      toAnnounce = true;
      announceNow();
      redraw();
    },
    refreshed() {
      live.refreshed();
      styles.refreshed();
    },
    stop() {
      editing?.finish();
      stopping.abort();
      live.stop();
      styles.stop();
      drag = null;
      choose(null, []);
      dropBox.remove();
      resized.disconnect();
      changed.disconnect();
      if (frame !== null) view.cancelAnimationFrame(frame);
      hoverBox.remove();
      selectedBox.remove();
    },
  };
}

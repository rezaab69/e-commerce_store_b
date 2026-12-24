// The bridge runtime (storefront §12.1, §12.2; P5.1.4): in a preview framed by the admin's editor,
// outlines what is hovered and selected, tells the editor what was clicked and which page is
// shown, and does what the editor asks. It listens only to its parent window, at the admin's
// origin, and speaks only to that origin. What the editor changes shows at once where it can
// (`live-values.ts`), and the server's rendering follows.
import {
  bridgeMessage,
  type EditorMessage,
  type PreviewMessage,
  type PreviewTarget,
  readEditorMessage,
} from '@sb/contracts/editor-bridge';
import type { SettingsManifest } from '@sb/theme-sdk/document';

import { createLiveValues } from './live-values.ts';

// The SDK's `PREVIEW_PARAMETER`, whose entry point for the server would load with it here.
const PREVIEW_PARAMETER = 'preview';
const SECTION = '[data-sb-section-id][data-sb-template]';
const BLOCK = '[data-sb-block-id]';
const FAILED = '[data-sb-section-error]';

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
  const section = [...document.querySelectorAll<HTMLElement>(SECTION)].find(
    ({ dataset }) =>
      dataset.sbTemplate === target.template && dataset.sbSectionId === target.sectionId,
  );
  if (section === undefined) return null;
  const block = [...section.querySelectorAll<HTMLElement>(BLOCK)].find(
    ({ dataset }) => dataset.sbBlockId === target.blockId,
  );
  return block ?? section;
}

/** An outline over the page: no part of it, so that no theme's layout changes or hides it. */
function outline(document: Document, kind: 'hover' | 'selected'): HTMLElement {
  const box = document.createElement('div');
  box.dataset.sbOutline = kind;
  box.setAttribute('aria-hidden', 'true');
  box.hidden = true;
  Object.assign(box.style, {
    position: 'fixed',
    boxSizing: 'border-box',
    pointerEvents: 'none',
    zIndex: '2147483647',
    border: kind === 'selected' ? '2px solid #2563eb' : '2px dashed #2563eb',
    // Seen on a blue page too.
    boxShadow: '0 0 0 1px #ffffff, inset 0 0 0 1px #ffffff',
  });
  document.documentElement.append(box);
  return box;
}

function place(box: HTMLElement, element: Element | null): void {
  box.toggleAttribute('hidden', element === null);
  if (element === null) return;
  const { left, top, width, height } = element.getBoundingClientRect();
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
  let selected: PreviewTarget | null = null;
  let hovered: PreviewTarget | null = null;
  let greeted = false;
  let toAnnounce = false;
  // Selected before it is on the page, as what was just added is: shown once it is there.
  let toReveal = false;
  let frame: number | null = null;
  let failed: readonly PreviewTarget[] = [];
  const live = createLiveValues({ view, schema, targetOf });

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
    place(hoverBox, sameTarget(hovered, selected) ? null : elementOf(document, hovered));
  };
  const redraw = () => {
    frame ??= view.requestAnimationFrame(draw);
  };

  const renderAgain = () => {
    live.refreshing();
    refresh();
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
        selected = message.target;
        toReveal = true;
        redraw();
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
    if (target === null || sameTarget(target, selected)) return;
    event.preventDefault();
    event.stopPropagation();
    selected = target;
    toReveal = false;
    send({ type: 'selected', target });
    redraw();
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
    },
    stop() {
      stopping.abort();
      live.stop();
      resized.disconnect();
      changed.disconnect();
      if (frame !== null) view.cancelAnimationFrame(frame);
      hoverBox.remove();
      selectedBox.remove();
    },
  };
}

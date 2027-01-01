// The own styles of elements as the editor has them, ahead of the server (ADR-031): written into the
// page's head, while the server's rules for the same element are out of use, until the page has
// been rendered with them. The rules are made by the function the server uses.
import type { PreviewTarget } from '@sb/contracts/editor-bridge';
import { type SettingsManifest, shownStyle } from '@sb/theme-sdk/document';
import { elementCss, styleKey } from '@sb/theme-sdk/runtime';

const SERVER = 'data-sb-css';

export interface LiveStyles {
  show(target: PreviewTarget, style: Readonly<Record<string, unknown>> | null): void;
  /** The page is about to be rendered again with everything shown so far, then it has been. */
  refreshing(): void;
  refreshed(): void;
  stop(): void;
}

interface Held {
  readonly target: PreviewTarget;
  readonly sheet: HTMLStyleElement;
  readonly turn: number;
}

export function createLiveStyles(
  view: Window & typeof globalThis,
  schema: SettingsManifest,
  sectionOf: (target: PreviewTarget) => Element | null,
): LiveStyles {
  const { document } = view;
  const themeColors = Object.keys(schema).filter((key) => schema[key]?.kind === 'color');
  const held = new Map<string, Held>();
  let turn = 0;
  let refreshTurn = 0;

  const serverSheets = ({ target }: Held): HTMLStyleElement[] =>
    [
      ...(sectionOf(target)?.querySelectorAll<HTMLStyleElement>(`:scope > style[${SERVER}]`) ?? []),
    ].filter((sheet) => sheet.getAttribute(SERVER) === (target.blockId ?? ''));

  /** A sheet that React writes again comes into use again, so this runs after every change. */
  const setAside = () => {
    for (const it of held.values()) for (const sheet of serverSheets(it)) sheet.disabled = true;
  };
  const changed = new view.MutationObserver(setAside);
  changed.observe(document.body, { childList: true, characterData: true, subtree: true });

  const release = (key: string, it: Held) => {
    held.delete(key);
    it.sheet.remove();
    for (const sheet of serverSheets(it)) sheet.disabled = false;
  };

  return {
    show(target, style) {
      turn += 1;
      const key = JSON.stringify([target.template, target.sectionId, target.blockId]);
      const sheet = held.get(key)?.sheet ?? document.createElement('style');
      const rules = shownStyle(style ?? {}, { themeColors });
      const element = {
        key: styleKey(target.template, target.sectionId),
        blockId: target.blockId ?? undefined,
      };
      sheet.textContent = rules === null ? '' : elementCss(element, rules);
      if (!sheet.isConnected) document.head.append(sheet);
      held.set(key, { target, sheet, turn });
      setAside();
    },
    refreshing() {
      refreshTurn = turn;
    },
    refreshed() {
      for (const [key, it] of held) if (it.turn <= refreshTurn) release(key, it);
    },
    stop() {
      changed.disconnect();
      for (const [key, it] of held) release(key, it);
    },
  };
}

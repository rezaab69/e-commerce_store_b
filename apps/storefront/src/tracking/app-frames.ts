// What the store's apps add to every page (API-008; P8.6.2; ADR-030): windows in a corner, such as a
// chat, and pixels, which nobody sees. Each is a page of the app in a sandboxed frame without an
// origin, so it reaches neither this page nor any storage. Asked for only when there is one and the
// visitor allows it: before that, nothing is requested of the app's server.
import type { AppFrame, AppFrames, ConsentCategory } from './consent.ts';
import type { CommerceEvent } from './commerce-events.ts';

const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';

/** Told to those who write apps (the guide “Apps”): these names do not change. */
const SIZE_MESSAGE = 'sb-app-size';
const EVENT_MESSAGE = 'sb-app-event';
const PAGE_MESSAGE = 'sb-app-page';

/** Of a window, in pixels, before the app says another size and at most. */
const SIZE_MIN = 64;
const WIDTH_MAX = 400;
const HEIGHT_MAX = 640;

type May = (category: ConsentCategory) => boolean;

export const isAllowed = ({ consent }: AppFrame, may: May): boolean =>
  consent === 'none' || may(consent);

function frameOf({ name, url }: AppFrame): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  frame.title = name;
  frame.setAttribute('sandbox', SANDBOX);
  frame.referrerPolicy = 'no-referrer';
  frame.src = url;
  return frame;
}

/** An opaque origin has no name to send to; nothing of the shopper's is in any message. */
function tell(frame: HTMLIFrameElement, message: Readonly<Record<string, unknown>>): void {
  // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- see above
  frame.contentWindow?.postMessage(message, '*');
}

/** A pixel; what happens before it has loaded waits for it. */
export function appPixel(pixel: AppFrame): (event: CommerceEvent) => void {
  const frame = frameOf(pixel);
  frame.hidden = true;
  let waiting: CommerceEvent[] | null = [];
  frame.addEventListener('load', () => {
    const missed = waiting ?? [];
    waiting = null;
    for (const event of missed) tell(frame, { type: EVENT_MESSAGE, event });
  });
  document.body.append(frame);
  return (event) => {
    if (waiting === null) tell(frame, { type: EVENT_MESSAGE, event });
    else waiting.push(event);
  };
}

const within = (value: unknown, maximum: number): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(Math.max(Math.round(value), SIZE_MIN), maximum)
    : null;

/** The size a message of a window asks for; `null` for any other message. */
export function sizeOf(data: unknown): { readonly width: number; readonly height: number } | null {
  if (typeof data !== 'object' || data === null) return null;
  const { type, width, height } = data as Readonly<Record<string, unknown>>;
  if (type !== SIZE_MESSAGE) return null;
  const size = { width: within(width, WIDTH_MAX), height: within(height, HEIGHT_MAX) };
  return size.width === null || size.height === null
    ? null
    : { width: size.width, height: size.height };
}

function windowOf(embed: AppFrame, place: number): HTMLIFrameElement {
  const frame = frameOf(embed);
  Object.assign(frame.style, {
    position: 'fixed',
    insetBlockEnd: '1rem',
    // One beside the other, as they were installed.
    insetInlineEnd: `calc(1rem + ${String(place * (SIZE_MIN + 8))}px)`,
    inlineSize: `${String(SIZE_MIN)}px`,
    blockSize: `${String(SIZE_MIN)}px`,
    maxInlineSize: 'calc(100vw - 2rem)',
    maxBlockSize: 'calc(100vh - 2rem)',
    border: '0',
    zIndex: '40',
    colorScheme: 'normal',
  });
  addEventListener('message', ({ data, source }) => {
    if (source !== frame.contentWindow) return;
    const size = sizeOf(data);
    if (size === null) return;
    frame.style.inlineSize = `${String(size.width)}px`;
    frame.style.blockSize = `${String(size.height)}px`;
  });
  return frame;
}

/** For the page's life: moving between pages keeps a chat as it is. */
const windows = new Map<string, HTMLIFrameElement>();

/**
 * Shows the windows the visitor allows, and tells those that are there where the visitor is now.
 * Whether any is there only because the visitor allows it: a later no has to take it away.
 */
export function showEmbeds({ frames, page }: AppFrames, may: May): boolean {
  for (const embed of frames) {
    if (embed.kind !== 'embed' || !isAllowed(embed, may)) continue;
    const shown = windows.get(embed.id);
    if (shown === undefined) {
      const frame = windowOf(embed, windows.size);
      windows.set(embed.id, frame);
      document.body.append(frame);
    } else {
      tell(shown, { type: PAGE_MESSAGE, page: page.kind, resourceId: page.resourceId });
    }
  }
  return frames.some(({ consent, id }) => consent !== 'none' && windows.has(id));
}

'use client';

// The frame a merchant's own HTML runs in (storefront §15; THM-012, P5.5.5). `sandbox` without
// `allow-same-origin` gives it an opaque origin: its scripts reach neither the page around it, nor
// cookies, storage or anything of the shopper's. The two sides say only this to each other: the
// page its colors, the frame its height. Neither message holds anything of the store's.
import { type JSX, useEffect, useRef, useState } from 'react';

/** What the frame may do. Never `allow-same-origin`, nor any navigation of the page itself. */
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';

const HEIGHT_MESSAGE = 'sb-html-height';
const LOOK_MESSAGE = 'sb-html-look';
const HEIGHT_MAX = 10_000;

/** In the frame, ahead of the merchant's HTML: tells its height, and takes the page's colors. */
const FRAME_SCRIPT = `(() => {
  const root = document.documentElement;
  const tell = () => parent.postMessage(
    { type: '${HEIGHT_MESSAGE}', height: Math.ceil(root.getBoundingClientRect().height) }, '*');
  addEventListener('message', (event) => {
    if (event.source !== parent || event.data?.type !== '${LOOK_MESSAGE}') return;
    root.style.color = String(event.data.color);
    root.style.backgroundColor = String(event.data.background);
    tell();
  });
  new ResizeObserver(tell).observe(root);
})();`;

/** The frame's document: the merchant's HTML as it is, since nothing outside it is in its reach. */
function frameDocument(html: string): string {
  return (
    '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width"><base target="_blank">' +
    '<style>body{margin:0;font-family:system-ui,sans-serif;line-height:1.5;overflow-wrap:break-word}' +
    'img,video,iframe{max-width:100%}</style>' +
    `<script>${FRAME_SCRIPT}</script></head><body>${html}</body></html>`
  );
}

/** The height a message of the frame tells; `null` for any other message. */
function heightOf(data: unknown): number | null {
  if (typeof data !== 'object' || data === null || !('type' in data) || !('height' in data)) {
    return null;
  }
  const { type, height } = data;
  return type === HEIGHT_MESSAGE && typeof height === 'number' && height >= 0
    ? Math.min(height, HEIGHT_MAX)
    : null;
}

/**
 * The color behind an element: that of the closest one around it that has any. Alone in its frame,
 * nothing else tells which color its text stands on: neither the merchant's HTML nor a tool that
 * checks contrast.
 */
function backgroundOf(element: Element): string {
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    const { backgroundColor } = getComputedStyle(at);
    if (!/^(?:|transparent|rgba\(.*, 0\))$/.test(backgroundColor)) return backgroundColor;
  }
  return 'transparent';
}

/** Tells the frame the page's colors, on which it tells its height again. */
function greet(frame: HTMLIFrameElement): void {
  const look = {
    type: LOOK_MESSAGE,
    color: getComputedStyle(frame).color,
    background: backgroundOf(frame),
  };
  // An opaque origin has no name to send to; the message holds nothing but two colors.
  // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- see above
  frame.contentWindow?.postMessage(look, '*');
}

export interface HtmlFrameProps {
  readonly html: string;
  /** What the frame is, for assistive technology. */
  readonly title: string;
  /** In the editor's preview a click selects the section: it does not go into the frame. */
  readonly inPreview: boolean;
}

export function HtmlFrame({ html, title, inPreview }: HtmlFrameProps): JSX.Element {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null) return undefined;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const told = heightOf(event.data);
      if (told !== null) setHeight(told);
    };
    const onLoad = () => {
      greet(frame);
    };
    window.addEventListener('message', onMessage);
    frame.addEventListener('load', onLoad);
    return () => {
      window.removeEventListener('message', onMessage);
      frame.removeEventListener('load', onLoad);
    };
  }, [html]);
  // On every render: the frame may have loaded before the page's script did, and in the editor the
  // page is rendered again with other colors around the same frame.
  useEffect(() => {
    if (frameRef.current !== null) greet(frameRef.current);
  });
  return (
    <iframe
      ref={frameRef}
      title={title}
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={frameDocument(html)}
      style={{
        display: 'block',
        inlineSize: '100%',
        blockSize: `${String(height)}px`,
        border: 0,
        ...(inPreview ? { pointerEvents: 'none' } : {}),
      }}
    />
  );
}

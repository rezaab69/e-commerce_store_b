'use client';

// The frame a merchant's own HTML runs in (storefront §15; THM-012, P5.5.5), and the one of an app's
// block (ADR-030). `sandbox` without
// `allow-same-origin` gives it an opaque origin: its scripts reach neither the page around it, nor
// cookies, storage or anything of the shopper's. The two sides say only this to each other: the
// page its colors, the frame its height. Neither message holds anything of the store's.
import { type JSX, useEffect, useRef, useState } from 'react';

/** What the frame may do. Never `allow-same-origin`, nor any navigation of the page itself. */
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';

const HTML_MESSAGES = { height: 'sb-html-height', look: 'sb-html-look' };
/** Told to those who write apps (the guide “Apps”): these names do not change. */
const APP_MESSAGES = { height: 'sb-app-height', look: 'sb-app-look' };
type Messages = typeof HTML_MESSAGES;
const HEIGHT_MAX = 10_000;

/** In the frame, ahead of the merchant's HTML: tells its height, and takes the page's colors. */
const FRAME_SCRIPT = `(() => {
  const root = document.documentElement;
  const tell = () => parent.postMessage(
    { type: '${HTML_MESSAGES.height}', height: Math.ceil(root.getBoundingClientRect().height) }, '*');
  addEventListener('message', (event) => {
    if (event.source !== parent || event.data?.type !== '${HTML_MESSAGES.look}') return;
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
function heightOf(data: unknown, messages: Messages): number | null {
  if (typeof data !== 'object' || data === null || !('type' in data) || !('height' in data)) {
    return null;
  }
  const { type, height } = data;
  return type === messages.height && typeof height === 'number' && height >= 0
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
function greet(frame: HTMLIFrameElement, messages: Messages): void {
  const look = {
    type: messages.look,
    color: getComputedStyle(frame).color,
    background: backgroundOf(frame),
  };
  // An opaque origin has no name to send to; the message holds nothing but two colors.
  // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- see above
  frame.contentWindow?.postMessage(look, '*');
}

interface FrameProps {
  /** What the frame is, for assistive technology. */
  readonly title: string;
  /** In the editor's preview a click selects the section: it does not go into the frame. */
  readonly inPreview: boolean;
}

export interface HtmlFrameProps extends FrameProps {
  readonly html: string;
}

export function HtmlFrame({ html, ...frame }: HtmlFrameProps): JSX.Element {
  return <SandboxedFrame {...frame} content={frameDocument(html)} messages={HTML_MESSAGES} />;
}

export interface AppFrameProps extends FrameProps {
  /** The app's address, on `https`. */
  readonly src: string;
}

export function AppFrame({ src, ...frame }: AppFrameProps): JSX.Element {
  return <SandboxedFrame {...frame} content={{ src }} messages={APP_MESSAGES} />;
}

function SandboxedFrame({
  title,
  inPreview,
  content,
  messages,
}: FrameProps & {
  /** The frame's document itself, or its address. */
  readonly content: string | { readonly src: string };
  readonly messages: Messages;
}): JSX.Element {
  const source = typeof content === 'string' ? content : content.src;
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null) return undefined;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return;
      const told = heightOf(event.data, messages);
      if (told !== null) setHeight(told);
    };
    const onLoad = () => {
      greet(frame, messages);
    };
    window.addEventListener('message', onMessage);
    frame.addEventListener('load', onLoad);
    return () => {
      window.removeEventListener('message', onMessage);
      frame.removeEventListener('load', onLoad);
    };
  }, [source, messages]);
  // On every render: the frame may have loaded before the page's script did, and in the editor the
  // page is rendered again with other colors around the same frame.
  useEffect(() => {
    if (frameRef.current !== null) greet(frameRef.current, messages);
  });
  return (
    <iframe
      ref={frameRef}
      title={title}
      sandbox={SANDBOX}
      referrerPolicy="no-referrer"
      {...(typeof content === 'string' ? { srcDoc: content } : { src: source, loading: 'lazy' })}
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

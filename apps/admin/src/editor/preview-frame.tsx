// The preview (UX §6.2; storefront §11, §12.2): the store itself, in draft mode, in a frame as
// wide as the device, scaled into its pane. It owns the editor's side of the bridge: messages are
// taken only from the frame, at the store's origin, and sent only to that origin.
import {
  bridgeMessage,
  type EditorMessage,
  type PreviewMessage,
  readPreviewMessage,
} from '@sb/contracts/editor-bridge';
import { Banner, Button } from '@sb/ui';
import {
  type JSX,
  type ReactNode,
  type Ref,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'use-intl';

import { previewAddress } from '../themes/preview-address.ts';
import {
  type Device,
  type FrameLayout,
  frameLayout,
  type Size,
  type Zoom,
} from './frame-layout.ts';

export interface PreviewHandle {
  send(message: EditorMessage): void;
}

/** How long a page that has loaded may take to greet the editor. */
const GREETING_MS = 8_000;
/** How long the first page may take to load at all. */
const FIRST_LOAD_MS = 30_000;

function useSize(): [Ref<HTMLDivElement>, Size] {
  const paneRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (pane === null) return;
    const measure = () => {
      setSize({ width: pane.clientWidth, height: pane.clientHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [paneRef, size];
}

export interface PreviewFrameProps {
  readonly ref: Ref<PreviewHandle>;
  readonly storeUrl: string;
  readonly token: string;
  /** The page to open first; later ones are asked for with `navigate`. */
  readonly startPath: string;
  readonly device: Device;
  readonly zoom: Zoom;
  readonly onMessage: (message: PreviewMessage) => void;
  /** Starts the preview again, on the home page. */
  readonly onRestart: () => void;
  /** What the editor draws over the page. */
  readonly children?: (layout: FrameLayout) => ReactNode;
}

export function PreviewFrame({
  ref,
  storeUrl,
  token,
  startPath,
  device,
  zoom,
  onMessage,
  onRestart,
  children,
}: PreviewFrameProps): JSX.Element {
  const t = useTranslations('admin.editor');
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [paneRef, pane] = useSize();
  const [status, setStatus] = useState<'loading' | 'ready' | 'unreachable'>('loading');
  // The address is the first page's only: the frame goes on by itself.
  const [address] = useState(() => previewAddress(storeUrl, startPath, token));
  const { origin } = new URL(storeUrl);
  // A page greets before or after its `load` event. One that loads without a greeting is no page
  // of the preview: it refused the frame, or is another site.
  const greetedRef = useRef(false);
  const connectedRef = useRef(false);
  const timerRef = useRef<number | null>(null);

  const waitFor = (ms: number) => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setStatus('unreachable');
    }, ms);
  };
  const stopWaiting = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  useImperativeHandle(ref, () => ({
    send(message) {
      // Before the first page has greeted, nobody listens; the editor sends the selection then.
      if (!connectedRef.current) return;
      frameRef.current?.contentWindow?.postMessage(bridgeMessage(message), origin);
    },
  }));

  const receive = useEffectEvent((event: MessageEvent) => {
    if (event.origin !== origin || event.source !== frameRef.current?.contentWindow) return;
    const message = readPreviewMessage(event.data);
    if (message === null) return;
    if (message.type === 'ready') {
      stopWaiting();
      greetedRef.current = true;
      connectedRef.current = true;
      setStatus('ready');
    }
    onMessage(message);
  });
  const startWaiting = useEffectEvent(() => {
    waitFor(FIRST_LOAD_MS);
  });
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      receive(event);
    };
    window.addEventListener('message', listen);
    startWaiting();
    return () => {
      window.removeEventListener('message', listen);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const layout = frameLayout(pane, device, zoom);
  return (
    <div ref={paneRef} className="relative min-h-0 flex-1 overflow-auto bg-surface-sunken">
      <div
        className="relative mx-auto overflow-hidden"
        style={{ width: layout.shown.width, height: layout.shown.height }}
      >
        <iframe
          ref={frameRef}
          title={t('previewTitle')}
          src={address}
          // It may run the store's pages, but not take the admin's window elsewhere.
          // The store is another origin, so it cannot reach the admin or lift the sandbox.
          // eslint-disable-next-line @eslint-react/dom-no-unsafe-iframe-sandbox
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          onLoad={() => {
            if (greetedRef.current) greetedRef.current = false;
            else waitFor(GREETING_MS);
          }}
          className="block border-0 bg-white"
          style={{
            width: layout.page.width,
            height: layout.page.height,
            transform: `scale(${String(layout.scale)})`,
            transformOrigin: '0 0',
          }}
        />
        {status === 'ready' ? children?.(layout) : null}
      </div>
      {status === 'ready' ? null : (
        <div className="absolute inset-x-0 top-0 p-4" role="status">
          {status === 'loading' ? (
            <p className="mx-auto w-fit rounded-md bg-surface-raised px-3 py-2 text-sm shadow-md">
              {t('previewLoading')}
            </p>
          ) : (
            <Banner
              tone="warning"
              title={t('unreachable')}
              description={t('unreachableDescription')}
              action={<Button onClick={onRestart}>{t('backToHome')}</Button>}
            />
          )}
        </div>
      )}
    </div>
  );
}

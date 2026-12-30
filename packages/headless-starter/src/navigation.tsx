// Moving between pages without loading the document again: enough for a shop this small. Take a
// router of your framework when it grows.
import { type JSX, type MouseEvent, type ReactNode, useSyncExternalStore } from 'react';

const MOVED = 'shop:moved';

export function go(path: string): void {
  history.pushState(null, '', path);
  dispatchEvent(new Event(MOVED));
  scrollTo(0, 0);
}

function subscribe(changed: () => void): () => void {
  addEventListener('popstate', changed);
  addEventListener(MOVED, changed);
  return () => {
    removeEventListener('popstate', changed);
    removeEventListener(MOVED, changed);
  };
}

export const usePath = (): string => useSyncExternalStore(subscribe, () => location.pathname);

export function Link({
  to,
  children,
}: {
  readonly to: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <a
      href={to}
      onClick={(event: MouseEvent) => {
        // A new tab, or whatever else the shopper's keys ask for, is the browser's.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(to);
      }}
    >
      {children}
    </a>
  );
}

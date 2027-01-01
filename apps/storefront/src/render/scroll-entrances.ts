// What `Entrances` does, apart from React (ADR-031).

/** The SDK's `WAITING_ATTRIBUTE`, whose entry point for the server would load with it here. */
const WAITING = 'data-sb-wait';

/** Holds back the elements at `selector` that are below the screen until they are scrolled to. */
export function startEntrances(view: Window & typeof globalThis, selector: string): () => void {
  const { document } = view;
  if (
    typeof view.IntersectionObserver !== 'function' ||
    view.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    return () => undefined;
  }
  const seen = new WeakSet<Element>();
  const observer = new view.IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        target.removeAttribute(WAITING);
      }
    },
    // A little of it, so that the merchant's animation is seen rather than missed at the edge.
    { rootMargin: '0px 0px -8% 0px' },
  );
  const hold = () => {
    for (const element of document.querySelectorAll(selector)) {
      if (seen.has(element)) continue;
      seen.add(element);
      if (element.getBoundingClientRect().top < view.innerHeight) continue;
      element.setAttribute(WAITING, '');
      observer.observe(element);
    }
  };
  hold();
  // Sections that stream in after this are there once the page has loaded.
  view.addEventListener('load', hold, { once: true });
  // Focus moves to a link that waits: it is shown at once.
  const onFocus = ({ target }: FocusEvent) => {
    if (target instanceof view.Element) {
      target.closest(`[${WAITING}]`)?.removeAttribute(WAITING);
    }
  };
  document.addEventListener('focusin', onFocus);
  // Paper has no scrolling.
  const onPrint = () => {
    for (const element of document.querySelectorAll(`[${WAITING}]`)) {
      element.removeAttribute(WAITING);
    }
  };
  view.addEventListener('beforeprint', onPrint);
  return () => {
    observer.disconnect();
    view.removeEventListener('load', hold);
    view.removeEventListener('beforeprint', onPrint);
    document.removeEventListener('focusin', onFocus);
    onPrint();
  };
}

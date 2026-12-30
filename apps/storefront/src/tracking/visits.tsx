'use client';
// What a live page measures (ANL-003, SFR-011, SFR-012; storefront §15), and the visitor's say in it.
// Small, as every page has it: the pixels are a file of their own, asked for only when it is needed.
// The question is in the page from the start (`ask-early.ts`). Until a visitor may be measured, nothing is sent and nothing is loaded.
import { CART_ADDED_EVENT, type CartAdded } from '@sb/theme-sdk/client';
import { type JSX, useEffect, useRef, useState } from 'react';

import { campaignOf } from './campaign.ts';
import { hasPixels, isOpen, mayTrack, type Tracking } from './consent.ts';
import { ConsentDialog, type ConsentTexts } from './consent-dialog.tsx';
import type { CommerceEvent, TrackedItem } from './commerce-events.ts';
import { VISIT_PATH } from './paths.ts';
import { choose, visitor } from './visitor.ts';

/** The product of the page, as pixels name it: by the variant shown first, as in the feeds. */
export interface ViewedProduct extends Omit<TrackedItem, 'quantity'> {
  readonly productId: string;
  readonly currency: string;
}

export interface VisitsProps {
  readonly path: string;
  readonly product: ViewedProduct | null;
  readonly tracking: Tracking;
  readonly texts: ConsentTexts;
}

type Send = (event: CommerceEvent) => void;

/** One start for a page's life; the pixels keep what they are told until they have loaded. */
let started: Promise<Send> | null = null;

/** Whether a window of an app is there that only a yes brought: it stays for the page's life. */
let hasEmbeds = false;

function toEmbeds({ apps, consent }: Tracking): void {
  if (apps?.frames.some(({ kind }) => kind === 'embed') !== true) return;
  const state = visitor();
  void import('./app-frames.ts').then(
    ({ showEmbeds }) => {
      hasEmbeds = showEmbeds(apps, (category) => mayTrack(category, consent, state));
    },
    () => {
      // Blocked by the browser, as pixels may be.
    },
  );
}

/** Whether it was told: nothing is, to pixels the visitor does not allow. */
function toPixels(tracking: Tracking, event: CommerceEvent): boolean {
  if (!hasPixels(tracking)) return false;
  const state = visitor();
  const may = (category: 'analytics' | 'marketing') => mayTrack(category, tracking.consent, state);
  if (!may('analytics') && !may('marketing')) return false;
  started ??= import('./pixels.ts').then(({ startPixels }) => startPixels(tracking, may));
  void started.then(
    (send) => {
      send(event);
    },
    () => {
      // Blocked by the browser: the visitor's own choice too.
    },
  );
  return true;
}

function sendView({ path, product }: Pick<VisitsProps, 'path' | 'product'>): void {
  const body = {
    type: product === null ? 'page_view' : 'product_view',
    path,
    referrer: document.referrer === '' ? undefined : document.referrer.slice(0, 500),
    campaign: campaignOf(location.search),
    productId: product?.productId,
  };
  navigator.sendBeacon(VISIT_PATH, JSON.stringify(body));
}

const itemOf = (product: ViewedProduct): TrackedItem => {
  const { id, name, variant, brand, price } = product;
  return { id, name, variant, brand, price, quantity: 1 };
};

/** Whether what was pressed leads to the checkout. */
const leadsToCheckout = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest('a[href^="/checkout"], [formaction^="/checkout"]') !== null;

export function Visits({ path, product, tracking, texts }: VisitsProps): JSX.Element {
  const [asked, setAsked] = useState<'no' | 'first' | 'again'>('no');
  const seenRef = useRef<string | null>(null);

  useEffect(() => {
    // The server's page is the same for everyone: only the browser knows who was asked already.
    // eslint-disable-next-line @eslint-react/set-state-in-effect -- once, after the page is the browser's
    if (isOpen(tracking.consent, visitor())) setAsked('first');
  }, [tracking.consent]);

  // Again after the question was answered: `asked` turns.
  useEffect(() => {
    if (seenRef.current === path || !mayTrack('analytics', tracking.consent, visitor())) return;
    seenRef.current = path;
    sendView({ path, product });
  }, [asked, path, product, tracking.consent]);

  // Again on every page and after an answer: what is there already is told of the page.
  useEffect(() => {
    toEmbeds(tracking);
  }, [asked, path, tracking]);

  const viewedRef = useRef<string | null>(null);
  useEffect(() => {
    if (viewedRef.current === path || !toPixels(tracking, { type: 'page_view', path })) return;
    viewedRef.current = path;
    if (product !== null) {
      const { currency, price } = product;
      toPixels(tracking, {
        type: 'view_item',
        currency,
        value: price,
        items: [itemOf(product)],
      });
    }
  }, [asked, path, product, tracking]);

  useEffect(() => {
    const onAdded = (event: Event) => {
      const { variantId, quantity } = (event as CustomEvent<CartAdded>).detail;
      // Its price is known only where it is what the page is about.
      const shown = product?.id === variantId ? product : null;
      toPixels(tracking, {
        type: 'add_to_cart',
        currency: shown?.currency,
        value: shown?.price === undefined ? undefined : shown.price * quantity,
        items: [
          {
            name: product?.name,
            brand: product?.brand,
            price: shown?.price,
            id: variantId,
            quantity,
          },
        ],
      });
    };
    const onClick = ({ target }: Event) => {
      if (leadsToCheckout(target)) toPixels(tracking, { type: 'begin_checkout', items: [] });
    };
    window.addEventListener(CART_ADDED_EVENT, onAdded);
    document.addEventListener('click', onClick, { capture: true });
    return () => {
      window.removeEventListener(CART_ADDED_EVENT, onAdded);
      document.removeEventListener('click', onClick, { capture: true });
    };
  }, [product, tracking]);

  return (
    <>
      <p style={{ margin: 0, padding: '0.5rem 1rem', textAlign: 'center', fontSize: '0.8125rem' }}>
        <button
          type="button"
          style={{
            minBlockSize: '2.75rem',
            border: 0,
            background: 'none',
            color: 'inherit',
            font: 'inherit',
            textDecoration: 'underline',
            cursor: 'pointer',
          }}
          onClick={() => {
            setAsked('again');
          }}
        >
          {texts.reopen}
        </button>
      </p>
      <ConsentDialog
        // Opened again, it begins with what was chosen.
        key={asked === 'again' ? 'again' : 'first'}
        texts={texts}
        isShown={asked !== 'no'}
        isReopened={asked === 'again'}
        chosen={asked === 'again' ? visitor().choice : null}
        onClose={() => {
          setAsked('no');
        }}
        onChoose={(choice) => {
          choose(choice);
          // What already runs in the page cannot be stopped but by leaving it.
          if (started !== null || hasEmbeds) location.reload();
          else setAsked('no');
        }}
      />
    </>
  );
}

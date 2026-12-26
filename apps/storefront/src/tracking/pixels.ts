// The pixels a merchant connects without code (SFR-012; P6.5.2): Google Analytics 4, the Meta pixel
// and Google Tag Manager. This file is asked for only once the visitor may be tracked, so before
// that nothing of these services is requested. Identifiers were checked when they were saved, and
// are written into addresses and calls, never into markup.
import type { ConsentCategory, Tracking } from './consent.ts';

export interface TrackedItem {
  readonly id: string;
  readonly name?: string | undefined;
  readonly variant?: string | undefined;
  readonly brand?: string | undefined;
  /** In whole units of the currency, as the services want it. */
  readonly price?: number | undefined;
  readonly quantity: number;
}

export type CommerceEvent =
  | { readonly type: 'page_view'; readonly path: string }
  | {
      readonly type: 'view_item' | 'add_to_cart' | 'begin_checkout' | 'purchase';
      readonly currency?: string | undefined;
      readonly value?: number | undefined;
      readonly items: readonly TrackedItem[];
      /** The order, so that a service counts it once. */
      readonly orderId?: string | undefined;
    };

type Call = (...args: readonly unknown[]) => void;

interface MetaPixel extends Call {
  queue?: unknown[];
  callMethod?: Call;
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    fbq?: MetaPixel;
  }
}

function load(src: string): void {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  document.head.append(script);
}

type Send = (event: CommerceEvent) => void;

/** `gtag` puts its arguments themselves on the data layer, as Google's snippet does. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- they say what a call may have
function gtag(..._args: readonly unknown[]): void {
  // eslint-disable-next-line prefer-rest-params -- the library tells its calls by this object
  (window.dataLayer ??= []).push(arguments);
}

function itemsOf(items: readonly TrackedItem[]) {
  return items.map(({ id, name, variant, brand, price, quantity }) => ({
    item_id: id,
    item_name: name,
    item_variant: variant,
    item_brand: brand,
    price,
    quantity,
  }));
}

function googleAnalytics(id: string, marketing: boolean): Send {
  const ads = marketing ? 'granted' : 'denied';
  gtag('consent', 'default', {
    analytics_storage: 'granted',
    ad_storage: ads,
    ad_user_data: ads,
    ad_personalization: ads,
  });
  // eslint-disable-next-line no-restricted-syntax -- the library's own start, not a decision of ours
  gtag('js', new Date());
  gtag('config', id, { send_page_view: false });
  load(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`);
  return (event) => {
    if (event.type === 'page_view') {
      gtag('event', 'page_view', { page_location: `${location.origin}${event.path}` });
      return;
    }
    gtag('event', event.type, {
      transaction_id: event.orderId,
      currency: event.currency,
      value: event.value,
      items: itemsOf(event.items),
    });
  };
}

const META_NAMES = {
  view_item: 'ViewContent',
  add_to_cart: 'AddToCart',
  begin_checkout: 'InitiateCheckout',
  purchase: 'Purchase',
} as const;

function metaPixel(id: string): Send {
  const queue: unknown[] = [];
  const fbq: MetaPixel = (...args) => {
    if (fbq.callMethod === undefined) queue.push(args);
    else fbq.callMethod(...args);
  };
  Object.assign(fbq, { queue, push: fbq, loaded: true, version: '2.0' });
  window.fbq = fbq;
  Object.assign(window, { _fbq: fbq });
  load('https://connect.facebook.net/en_US/fbevents.js');
  fbq('init', id);
  return (event) => {
    if (event.type === 'page_view') {
      fbq('track', 'PageView');
      return;
    }
    fbq(
      'track',
      META_NAMES[event.type],
      {
        content_type: 'product',
        content_ids: event.items.map((item) => item.id),
        contents: event.items.map(({ id: item, quantity }) => ({ id: item, quantity })),
        currency: event.currency,
        value: event.value,
      },
      ...(event.orderId === undefined ? [] : [{ eventID: event.orderId }]),
    );
  };
}

function tagManager(id: string): Send {
  const layer = (window.dataLayer ??= []);
  // eslint-disable-next-line no-restricted-syntax -- the library's own start, not a decision of ours
  layer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  load(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`);
  return (event) => {
    if (event.type === 'page_view') {
      layer.push({ event: 'page_view', page_path: event.path });
      return;
    }
    // The last event's figures must not stay for the next (Google's own advice).
    layer.push({ ecommerce: null });
    layer.push({
      event: event.type,
      ecommerce: {
        transaction_id: event.orderId,
        currency: event.currency,
        value: event.value,
        items: itemsOf(event.items),
      },
    });
  };
}

/**
 * Starts the pixels the visitor allows. Tags inside Tag Manager can be anything, so it needs both
 * categories.
 */
export function startPixels(
  { googleAnalyticsId, metaPixelId, tagManagerId }: Tracking,
  may: (category: ConsentCategory) => boolean,
): Send {
  const analytics = may('analytics');
  const marketing = may('marketing');
  const senders: Send[] = [];
  if (googleAnalyticsId !== '' && analytics) {
    senders.push(googleAnalytics(googleAnalyticsId, marketing));
  }
  if (metaPixelId !== '' && marketing) senders.push(metaPixel(metaPixelId));
  if (tagManagerId !== '' && analytics && marketing) senders.push(tagManager(tagManagerId));
  return (event) => {
    for (const send of senders) send(event);
  };
}

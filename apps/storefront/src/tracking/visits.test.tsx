// @vitest-environment jsdom
// Nothing that is not necessary leaves the page before the visitor agreed, where the law asks for it
// (SFR-011, P6-WP5 Verify): no beacon, no script, no cookie.
import { CART_ADDED_EVENT } from '@sb/theme-sdk/client';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ConsentTexts } from './consent-dialog.tsx';
import type { Tracking } from './consent.ts';
import type { ViewedProduct, VisitsProps } from './visits.tsx';

const TRACKING: Tracking = {
  consent: 'where_required',
  googleAnalyticsId: 'G-ABC123',
  metaPixelId: '12345678',
  tagManagerId: 'GTM-ABC1',
};
const TEXTS: ConsentTexts = {
  title: 'Your privacy',
  description: 'We count visits.',
  acceptAll: 'Accept all',
  refuseAll: 'Refuse all',
  choose: 'Choose',
  save: 'Save my choice',
  close: 'Close',
  reopen: 'Privacy choices',
  necessary: 'Necessary',
  necessaryHelp: 'Cart',
  analytics: 'Statistics',
  analyticsHelp: 'Visits',
  marketing: 'Marketing',
  marketingHelp: 'Offers',
  policy: { href: '/policies/privacy', text: 'Privacy policy' },
};
const LAMP: ViewedProduct = {
  productId: 'prod_1',
  id: 'var_1',
  name: 'Lamp',
  price: 12.5,
  currency: 'EUR',
};

const beacon = vi.fn<(url: string, body: string) => boolean>(() => true);
const request = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));

function visitorIn(timeZone: string, refusesAll = false): void {
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    ...new Intl.DateTimeFormat('en').resolvedOptions(),
    timeZone,
  });
  Object.defineProperty(navigator, 'globalPrivacyControl', {
    value: refusesAll,
    configurable: true,
  });
}

const scripts = () =>
  [...document.head.querySelectorAll('script')].map(({ src }) => new URL(src).hostname);
const views = () => beacon.mock.calls.map(([, body]) => JSON.parse(body) as unknown);
const layer = () =>
  (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>));

/** A page of its own: what a page has started is kept with the module. */
async function open(over: Partial<VisitsProps> = {}) {
  vi.resetModules();
  const { Visits } = await import('./visits.tsx');
  return render(<Visits path="/" product={null} tracking={TRACKING} texts={TEXTS} {...over} />);
}

/** jsdom has none; it tells of an element's size as soon as it is watched. */
class SizeObserver {
  readonly #tell: () => void;
  constructor(tell: () => void) {
    this.#tell = tell;
  }
  observe(): void {
    this.#tell();
  }
  disconnect(): void {
    // Nothing is watched.
  }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', SizeObserver);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(240);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  beacon.mockClear();
  request.mockClear();
  document.head.replaceChildren();
  delete window.dataLayer;
  delete window.fbq;
  for (const name of ['sb_consent', '_ga', '_fbp']) document.cookie = `${name}=; Max-Age=0; Path=/`;
});

describe('where consent comes first (SFR-011)', () => {
  it('sends and loads nothing until the visitor accepts, then what they allowed', async () => {
    visitorIn('Europe/Berlin');
    await open({ path: '/products/lamp', product: LAMP });
    const accept = await screen.findByRole('button', { name: 'Accept all' });
    expect(beacon).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(scripts()).toEqual([]);
    expect(document.cookie).toBe('');

    fireEvent.click(accept);
    await waitFor(() => {
      expect(scripts().toSorted()).toEqual([
        'connect.facebook.net',
        'www.googletagmanager.com',
        'www.googletagmanager.com',
      ]);
    });
    expect(views()).toEqual([
      { type: 'product_view', path: '/products/lamp', productId: 'prod_1' },
    ]);
    expect(document.cookie).toMatch(/^sb_consent=1\.11\.[0-9a-f-]{36}$/);
    expect(request).toHaveBeenCalledWith('/consent', expect.objectContaining({ method: 'POST' }));
    expect(layer()).toContainEqual([
      'event',
      'view_item',
      expect.objectContaining({ currency: 'EUR', value: 12.5 }),
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps room at the page’s end for as long as it asks', async () => {
    visitorIn('Europe/Berlin');
    await open();
    const refuse = await screen.findByRole('button', { name: 'Refuse all' });
    expect(document.body.style.paddingBlockEnd).toBe('240px');
    fireEvent.click(refuse);
    expect(document.body.style.paddingBlockEnd).toBe('');
  });

  it('refuses as easily, and never asks again', async () => {
    visitorIn('Europe/Berlin');
    const { unmount } = await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Refuse all' }));
    expect(document.cookie).toContain('sb_consent=1.00.');
    unmount();

    await open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(beacon).not.toHaveBeenCalled();
    expect(scripts()).toEqual([]);
  });

  it.each([
    ['all', '1.11.'],
    ['none', '1.00.'],
  ])('takes the answer pressed before the page’s scripts ran: %s', async (pressed, kept) => {
    visitorIn('Europe/Berlin');
    vi.resetModules();
    const { Visits } = await import('./visits.tsx');
    const props = { path: '/', product: null, tracking: TRACKING, texts: TEXTS };
    const container = document.createElement('div');
    document.body.append(container);
    container.innerHTML = renderToString(<Visits {...props} />);
    const question = container.querySelector('section');
    if (question === null) throw new Error('no question');
    question.dataset.pressed = pressed;
    render(<Visits {...props} />, { container, hydrate: true });

    expect(document.cookie).toContain(`sb_consent=${kept}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('allows statistics alone, which Tag Manager is not', async () => {
    visitorIn('Europe/Berlin');
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Choose' }));
    const boxes = screen.getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes.map(({ checked, disabled }) => [checked, disabled])).toEqual([
      [true, true],
      [false, false],
      [false, false],
    ]);
    fireEvent.click(screen.getByRole('checkbox', { name: /Statistics/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save my choice' }));
    await waitFor(() => {
      expect(scripts()).toEqual(['www.googletagmanager.com']);
    });
    expect(layer()).toContainEqual([
      'consent',
      'default',
      expect.objectContaining({ analytics_storage: 'granted', ad_storage: 'denied' }),
    ]);
  });
});

describe('elsewhere', () => {
  it('counts at once without asking, until the visitor refuses', async () => {
    visitorIn('Asia/Tehran');
    const reload = vi.fn();
    vi.stubGlobal('location', {
      origin: 'https://shop.lamps.example',
      hostname: 'shop.lamps.example',
      protocol: 'https:',
      search: '?utm_source=news',
      reload,
    });
    await open();
    await waitFor(() => {
      expect(scripts()).toHaveLength(3);
    });
    expect(views()).toEqual([{ type: 'page_view', path: '/', campaign: { source: 'news' } }]);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Privacy choices' }));
    const refuse = await screen.findByRole('button', { name: 'Refuse all' });
    expect(document.activeElement?.textContent).toBe('Your privacy');
    fireEvent.click(refuse);
    // What runs already is stopped by leaving the page.
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('believes a browser that refuses for its user', async () => {
    visitorIn('Asia/Tehran', true);
    await open();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(beacon).not.toHaveBeenCalled();
    expect(scripts()).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks everywhere when the store wants it', async () => {
    visitorIn('Asia/Tehran');
    await open({ tracking: { ...TRACKING, consent: 'everywhere' } });
    expect(await screen.findByRole('dialog', { name: 'Your privacy' })).toBeTruthy();
    expect(beacon).not.toHaveBeenCalled();
  });
});

describe('what pixels are told (SFR-012)', () => {
  const META_ONLY = { ...TRACKING, googleAnalyticsId: '', tagManagerId: '' };

  it('is what the shopper does in the shop', async () => {
    visitorIn('Asia/Tehran');
    await open({ path: '/products/lamp', product: LAMP, tracking: META_ONLY });
    window.dispatchEvent(
      new CustomEvent(CART_ADDED_EVENT, { detail: { variantId: 'var_1', quantity: 2 } }),
    );
    const link = document.createElement('a');
    link.href = '/checkout';
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    document.body.append(link);
    link.click();
    link.remove();
    await waitFor(() => {
      expect(window.fbq?.queue?.map((call) => (call as unknown[]).slice(0, 2))).toEqual([
        ['init', '12345678'],
        ['track', 'PageView'],
        ['track', 'ViewContent'],
        ['track', 'AddToCart'],
        ['track', 'InitiateCheckout'],
      ]);
    });
    expect((window.fbq?.queue?.[3] as unknown[])[2]).toMatchObject({
      content_ids: ['var_1'],
      value: 25,
      currency: 'EUR',
    });
  });

  it('is nothing at all without a pixel', async () => {
    visitorIn('Asia/Tehran');
    await open({ tracking: { ...META_ONLY, metaPixelId: '' } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(views()).toHaveLength(1);
    expect(scripts()).toEqual([]);
  });
});

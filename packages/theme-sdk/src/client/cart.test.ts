// The browser's cart (P4.2.4): what the store's host answers is checked before a theme shows it;
// changes show at once, are sent one at a time and in order, and are taken back when refused; what
// the store says once is kept until the shopper dismisses it.
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type CartAnswer,
  cartUrl,
  parseCartAnswer,
  type ShownCart,
  type ShownCartLine,
} from './cart.ts';
import { type CartEnvironment, createCartStore } from './cart-store.ts';
import { resetPageCart, useCart } from './use-cart.ts';

function line(id: string, quantity: number, changes: Partial<ShownCartLine> = {}): ShownCartLine {
  return {
    id,
    title: `Product ${id}`,
    variant: null,
    href: `/products/${id}`,
    image: null,
    properties: [],
    quantity,
    maxQuantity: 9_999,
    unitPrice: '$1.00',
    compareAtPrice: null,
    total: `$${String(quantity)}.00`,
    problem: null,
    ...changes,
  };
}

function cartOf(lines: ShownCartLine[], changes: Partial<ShownCart> = {}): ShownCart {
  const count = lines.reduce((sum, { quantity }) => sum + quantity, 0);
  return {
    lines,
    itemCount: count,
    subtotal: `$${String(count)}.00`,
    discount: null,
    discountCodes: [],
    automaticDiscounts: [],
    total: `$${String(count)}.00`,
    taxesIncluded: false,
    isPrepared: false,
    note: '',
    checkoutReady: count > 0,
    announcement: `${String(count)} items`,
    notices: [],
    ...changes,
  };
}

const answerOf = (cart: ShownCart | null, message: string | null = null): CartAnswer => ({
  cart,
  message,
});

interface Sent {
  readonly url: string;
  readonly body: unknown;
  readonly answer: (answer: unknown) => Promise<void>;
  readonly fail: () => Promise<void>;
}

/** A page whose requests wait until the test answers them. */
function page({ search = '', kept = new Map<string, string>(), storage = true } = {}) {
  const sent: Sent[] = [];
  const visited: string[] = [];
  // The store goes on in promises: enough turns for the next request to leave.
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const environment: CartEnvironment = {
    fetch: (url, init) =>
      new Promise((resolve, reject) => {
        sent.push({
          url,
          body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
          answer: (answer) => {
            resolve(Response.json(answer));
            return settle();
          },
          fail: () => {
            reject(new TypeError('Failed to fetch'));
            return settle();
          },
        });
      }),
    search: () => search,
    go: (url) => visited.push(url),
    storage: () => {
      if (!storage) throw new DOMException('Denied', 'SecurityError');
      return {
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => void kept.set(key, value),
        removeItem: (key) => void kept.delete(key),
      };
    },
  };
  const at = (index: number): Sent => {
    const request = sent[index];
    if (request === undefined) throw new Error(`Request ${String(index)} was not sent`);
    return request;
  };
  return { store: createCartStore(environment), sent, at, visited, kept };
}

/** A page whose cart arrived. */
async function ready(cart: ShownCart, options?: Parameters<typeof page>[0]) {
  const opened = page(options);
  opened.store.load();
  await opened.at(0).answer(answerOf(cart));
  return opened;
}

describe('a cart as the store answers it', () => {
  const image = { url: 'https://img.example/l.webp', alt: 'A lantern', width: 128, height: 96 };
  const full = cartOf(
    [
      line('a', 2, {
        image,
        properties: [{ name: 'Engraving', value: 'Ada' }],
        variant: 'Large',
        compareAtPrice: '$2.00',
      }),
      line('b', 1, { href: null, maxQuantity: 0, problem: 'Sold out.' }),
    ],
    { discount: '$1.00', notices: [{ lineId: 'a', text: 'It changed.' }] },
  );

  it('is read when it is what the storefront answers', () => {
    for (const answer of [answerOf(full), answerOf(null, 'Busy'), answerOf(cartOf([]), 'No')]) {
      expect(parseCartAnswer(JSON.parse(JSON.stringify(answer)))).toEqual(answer);
    }
  });

  it.each([
    ['nothing', null],
    ['a text', 'cart'],
    ['no message', { cart: null }],
    ['a cart that is a list', { cart: [], message: null }],
    ['a line off the store', answerOf(cartOf([line('a', 1, { href: 'https://evil.example' })]))],
    ['a line of another host', answerOf(cartOf([line('a', 1, { href: '//evil.example' })]))],
    ['a broken quantity', answerOf(cartOf([line('a', 1.5)]))],
    ['a negative quantity', answerOf(cartOf([line('a', -1)]))],
    ['an image without a size', answerOf(cartOf([line('a', 1, { image: { url: 'u' } as never })]))],
    ['a notice without text', answerOf(cartOf([], { notices: [{ lineId: 'a' }] as never }))],
  ])('is refused with %s', (_name, value) => {
    expect(parseCartAnswer(value)).toBeNull();
  });

  it('is asked for in a preview with the page’s token', () => {
    expect(cartUrl('/cart/data')).toBe('/cart/data');
    expect(cartUrl('/cart/data', '?preview=')).toBe('/cart/data');
    expect(cartUrl('/cart/add', '?variant=v&preview=a%2Fb')).toBe('/cart/add?preview=a%2Fb');
  });
});

describe('the cart store', () => {
  it('asks once, however many components need the cart', async () => {
    const { store, sent, at } = page();
    const seen = vi.fn();
    const leave = store.subscribe(seen);
    store.load();
    store.load();
    expect(store.getState()).toMatchObject({ status: 'loading', cart: null, pending: false });

    await at(0).answer(answerOf(cartOf([line('a', 1)])));

    expect(sent.map(({ url }) => url)).toEqual(['/cart/data']);
    expect(store.getState()).toMatchObject({ status: 'ready', cart: { itemCount: 1 } });
    expect(seen).toHaveBeenCalled();
    leave();
    seen.mockClear();
    store.dismissNotices();
    expect(seen).not.toHaveBeenCalled();
  });

  it('says that the cart is unavailable, and asks again when told to', async () => {
    const { store, at } = page();
    store.load();
    await at(0).fail();
    expect(store.getState()).toMatchObject({ status: 'unavailable', cart: null });

    const again = store.refresh();
    await at(1).answer(answerOf(cartOf([])));
    await expect(again).resolves.toEqual({ ok: true, message: null });
    expect(store.getState().status).toBe('ready');
  });

  it('shows a quantity at once, with the store’s amounts until it has answered', async () => {
    const { store, at } = await ready(cartOf([line('a', 1), line('b', 2)]));
    const changing = store.setQuantity('a', 4);

    expect(store.getState()).toMatchObject({
      pending: true,
      cart: { itemCount: 6, total: '$3.00', lines: [{ quantity: 4, total: '$1.00' }, {}] },
    });
    expect(at(1)).toMatchObject({ url: '/cart/change', body: { lineId: 'a', quantity: 4 } });

    await at(1).answer(answerOf(cartOf([line('a', 4), line('b', 2)])));
    await expect(changing).resolves.toEqual({ ok: true, message: null });
    expect(store.getState()).toMatchObject({ pending: false, cart: { total: '$6.00' } });
  });

  it('hides a removed line at once, counts an added one, and shows a note', async () => {
    const { store, at } = await ready(cartOf([line('a', 1), line('b', 2)]));
    void store.setQuantity('b', 0);
    void store.add({ variantId: 'v', quantity: 5 });
    void store.setNote('Ring twice');

    const { cart } = store.getState();
    expect(cart?.lines.map(({ id }) => id)).toEqual(['a']);
    expect(cart).toMatchObject({ itemCount: 6, note: 'Ring twice' });

    await at(1).answer(answerOf(cartOf([line('a', 1)])));
    expect(at(2)).toMatchObject({ url: '/cart/add', body: { variantId: 'v', quantity: 5 } });
    await at(2).answer(answerOf(cartOf([line('a', 1), line('c', 5)])));
    expect(at(3)).toMatchObject({ url: '/cart/note', body: { note: 'Ring twice' } });
  });

  it('sends one change at a time, and only the last of a line that waits', async () => {
    const { store, sent, at } = await ready(cartOf([line('a', 1), line('b', 1)]));
    const outcomes = [2, 3, 4].map((quantity) => store.setQuantity('a', quantity));
    void store.setQuantity('b', 9);
    expect(sent).toHaveLength(2);
    expect(store.getState().cart?.lines.map(({ quantity }) => quantity)).toEqual([4, 9]);

    await at(1).answer(answerOf(cartOf([line('a', 2), line('b', 1)])));
    expect(at(2).body).toEqual({ lineId: 'a', quantity: 4 });
    await at(2).answer(answerOf(cartOf([line('a', 4), line('b', 1)])));
    await at(3).answer(answerOf(cartOf([line('a', 4), line('b', 9)])));

    expect(sent).toHaveLength(4);
    await expect(Promise.all(outcomes)).resolves.toHaveLength(3);
    expect(store.getState()).toMatchObject({ pending: false, cart: { itemCount: 13 } });
  });

  it('never merges two additions', async () => {
    const { store, sent, at } = await ready(cartOf([]));
    void store.add({ variantId: 'v', quantity: 1 });
    void store.add({ variantId: 'v', quantity: 1 });
    void store.add({ variantId: 'v', quantity: 1 });
    await at(1).answer(answerOf(cartOf([line('a', 1)])));
    await at(2).answer(answerOf(cartOf([line('a', 2)])));
    await at(3).answer(answerOf(cartOf([line('a', 3)])));
    expect(sent).toHaveLength(4);
  });

  it('takes a refused change back and says why, until a change succeeds', async () => {
    const { store, at } = await ready(cartOf([line('a', 1)]));
    const refused = store.setQuantity('a', 50);
    await at(1).answer(answerOf(cartOf([line('a', 1)]), 'Only 3 are available.'));
    await expect(refused).resolves.toEqual({ ok: false, message: 'Only 3 are available.' });
    expect(store.getState()).toMatchObject({
      message: 'Only 3 are available.',
      failed: false,
      cart: { itemCount: 1 },
    });

    void store.setQuantity('a', 3);
    await at(2).answer(answerOf(cartOf([line('a', 3)])));
    expect(store.getState().message).toBeNull();
  });

  it('applies and removes a discount code; a refusal is only the outcome', async () => {
    const code = { code: 'TEN', title: null, effect: '$1.00 off', problem: null };
    const held = cartOf([line('a', 1)], { discountCodes: [code] });
    const { store, sent, at } = await ready(held);

    const refused = store.applyDiscountCode('NOPE');
    await at(1).answer(answerOf(held, 'This code is not valid.'));
    expect(await refused).toEqual({ ok: false, message: 'This code is not valid.' });
    expect(store.getState()).toMatchObject({ message: null, failed: false });

    // Two in a row are both sent: the second may be about another code.
    const removed = store.removeDiscountCode('TEN');
    const applied = store.applyDiscountCode('FIVE');
    expect(store.getState()).toMatchObject({ pending: true, cart: { discountCodes: [] } });
    await at(2).answer(answerOf(cartOf([line('a', 1)])));
    await at(3).answer(answerOf(cartOf([line('a', 1)])));
    expect([await removed, await applied].map(({ ok }) => ok)).toEqual([true, true]);
    expect(sent.slice(1).map(({ url, body }) => [url, body])).toEqual([
      ['/cart/discount', { code: 'NOPE', applied: true }],
      ['/cart/discount', { code: 'TEN', applied: false }],
      ['/cart/discount', { code: 'FIVE', applied: true }],
    ]);
  });

  it('takes a change back when no answer arrives, or none that is one', async () => {
    const { store, at } = await ready(cartOf([line('a', 1)]));
    const lost = store.setQuantity('a', 2);
    await at(1).fail();
    await expect(lost).resolves.toEqual({ ok: false, message: null });
    expect(store.getState()).toMatchObject({ status: 'ready', failed: true });
    expect(store.getState().cart?.itemCount).toBe(1);

    void store.setQuantity('a', 2);
    await at(2).answer({ hello: 'world' });
    expect(store.getState().failed).toBe(true);
    void store.setQuantity('a', 2);
    await at(3).answer(answerOf(cartOf([line('a', 2)])));
    expect(store.getState().failed).toBe(false);
  });

  it('keeps notices over changes and pages until they are dismissed or their line is gone', async () => {
    const kept = new Map<string, string>();
    const told = [
      { lineId: 'a', text: 'A changed.' },
      { lineId: 'b', text: 'B changed.' },
    ];
    const first = await ready(cartOf([line('a', 1), line('b', 1)], { notices: told }), { kept });
    expect(first.store.getState().notices).toEqual(told);

    // The store says each once: the next page is not told again.
    const { store, at } = await ready(cartOf([line('a', 1), line('b', 1)]), { kept });
    expect(store.getState().notices).toEqual(told);

    const news = [{ lineId: 'a', text: 'A changed again.' }];
    void store.setQuantity('b', 0);
    await at(1).answer(answerOf(cartOf([line('a', 1)], { notices: news })));
    expect(store.getState().notices).toEqual(news);

    store.dismissNotices();
    expect(store.getState().notices).toEqual([]);
    expect(kept.size).toBe(0);
  });

  it('works without storage, and ignores what is not its own there', async () => {
    const notices = [{ lineId: 'a', text: 'A changed.' }];
    const denied = await ready(cartOf([line('a', 1)], { notices }), { storage: false });
    expect(denied.store.getState().notices).toEqual(notices);

    const kept = new Map([['sb-cart-notices', '[{"lineId":3}]']]);
    const odd = await ready(cartOf([line('a', 1)]), { kept });
    expect(odd.store.getState().notices).toEqual([]);
  });

  it('opens the page’s drawer, or the cart’s page without one', () => {
    const { store, visited } = page({ search: '?preview=tok' });
    const show = vi.fn();
    const takeBack = store.onOpen(show);
    store.open();
    expect(show).toHaveBeenCalledTimes(1);
    expect(visited).toEqual([]);

    takeBack();
    store.open();
    expect(visited).toEqual(['/cart?preview=tok']);
  });
});

describe('useCart', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    resetPageCart();
    window.sessionStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(answerOf(cartOf([line('a', 1)])))),
    );
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('shares one cart between the components of a page, and changes it', async () => {
    const { result: header } = renderHook(() => useCart());
    const { result: form } = renderHook(() => useCart());
    await waitFor(() => {
      expect(header.current.cart?.itemCount).toBe(1);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue(Response.json(answerOf(cartOf([line('a', 1), line('b', 2)]))));
    await act(() => form.current.add({ variantId: 'v', quantity: 2 }));
    expect(header.current.cart?.itemCount).toBe(3);

    for (const change of [
      () => form.current.setQuantity('b', 1),
      () => form.current.remove('b'),
      () => form.current.setNote('Hi'),
      () => form.current.refresh(),
    ]) {
      fetchMock.mockResolvedValue(Response.json(answerOf(cartOf([]))));
      await act(change);
    }
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/cart/data',
      '/cart/add',
      '/cart/change',
      '/cart/change',
      '/cart/note',
      '/cart/data',
    ]);
    const show = vi.fn();
    const takeBack = form.current.onOpen(show);
    act(() => {
      form.current.open();
      form.current.dismissNotices();
    });
    expect(show).toHaveBeenCalledTimes(1);
    takeBack();
  });

  it('asks again when the page returns from the browser’s history', async () => {
    const { unmount } = renderHook(() => useCart());
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const shown = (persisted: boolean) =>
      Object.assign(new Event('pageshow'), { persisted }) as PageTransitionEvent;
    act(() => {
      window.dispatchEvent(shown(false));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(shown(true));
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('goes to the cart’s page when the page has no drawer', () => {
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ search: '', assign } as never);
    const { result } = renderHook(() => useCart());
    result.current.open();
    expect(assign).toHaveBeenCalledWith('/cart');
    vi.restoreAllMocks();
  });
});

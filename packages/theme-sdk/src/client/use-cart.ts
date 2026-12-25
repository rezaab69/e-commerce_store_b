// `useCart` (storefront §3.2, §9): the one way a theme's client components read and change the
// shopper's cart. Every component on the page shares one cart. The server renders the initial
// state, the same for everyone; the cart arrives once the page is in the browser.
import { useEffect, useSyncExternalStore } from 'react';

import {
  type CartState,
  type CartStore,
  createCartStore,
  INITIAL_CART_STATE,
} from './cart-store.ts';

/** Told to the page when something was put into the cart: what the runtime measures it by (P6.5.2). */
export const CART_ADDED_EVENT = 'sb:cart-added';

export interface CartAdded {
  readonly variantId: string;
  readonly quantity: number;
}

let shared: CartStore | null = null;

/** The page's cart, made when a component first needs it in the browser. */
function pageCart(): CartStore {
  shared ??= createCartStore({
    fetch: (url, init) => fetch(url, init),
    search: () => window.location.search,
    go: (url) => {
      window.location.assign(url);
    },
    storage: () => window.sessionStorage,
  });
  return shared;
}

/** Forgets the page's cart, as a new page would. For tests. */
export function resetPageCart(): void {
  shared = null;
}

/** What `useCart` does; each may be called from an event handler or an effect. */
const ACTIONS = Object.freeze({
  add: (async (input) => {
    const outcome = await pageCart().add(input);
    if (outcome.ok) {
      const { variantId, quantity } = input;
      window.dispatchEvent(
        new CustomEvent<CartAdded>(CART_ADDED_EVENT, { detail: { variantId, quantity } }),
      );
    }
    return outcome;
  }) satisfies CartStore['add'],
  setQuantity: ((lineId, quantity) =>
    pageCart().setQuantity(lineId, quantity)) satisfies CartStore['setQuantity'],
  remove: (lineId: string) => pageCart().setQuantity(lineId, 0),
  setNote: ((note) => pageCart().setNote(note)) satisfies CartStore['setNote'],
  applyDiscountCode: ((code) =>
    pageCart().applyDiscountCode(code)) satisfies CartStore['applyDiscountCode'],
  removeDiscountCode: ((code) =>
    pageCart().removeDiscountCode(code)) satisfies CartStore['removeDiscountCode'],
  refresh: () => pageCart().refresh(),
  dismissNotices: () => {
    pageCart().dismissNotices();
  },
  open: () => {
    pageCart().open();
  },
  onOpen: ((show) => pageCart().onOpen(show)) satisfies CartStore['onOpen'],
});

export type UseCart = CartState & typeof ACTIONS;

export function useCart(): UseCart {
  const state = useSyncExternalStore(
    (listener) => pageCart().subscribe(listener),
    () => pageCart().getState(),
    () => INITIAL_CART_STATE,
  );
  useEffect(() => {
    pageCart().load();
    // A page from the browser's history shows the cart as it was when the shopper left it.
    const onShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted) void pageCart().refresh();
    };
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('pageshow', onShow);
    };
  }, []);
  return { ...state, ...ACTIONS };
}

import type { Cart, Money, StorefrontStore } from '@sb/sdk/storefront';
import { createContext, use } from 'react';

import type { Shop } from './shop.ts';

/** What every page has. */
export interface ShopContext {
  readonly shop: Shop;
  readonly store: StorefrontStore;
  readonly cart: Cart | null;
  readonly setCart: (cart: Cart | null) => void;
  readonly money: (amount: Money) => string;
}

export const Context = createContext<ShopContext | null>(null);

export function useShop(): ShopContext {
  const context = use(Context);
  if (context === null) throw new Error('There is no shop around this page');
  return context;
}

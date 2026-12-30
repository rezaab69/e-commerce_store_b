import type { Cart, StorefrontStore } from '@sb/sdk/storefront';
import { type JSX, type ReactNode, useCallback, useMemo, useState } from 'react';

import { Context, type ShopContext, useShop } from './context.ts';
import { Load } from './loading.tsx';
import { formatMoney } from './money.ts';
import { Link, usePath } from './navigation.tsx';
import { CartPage } from './pages/cart.tsx';
import { CheckoutPage, ReturnPage } from './pages/checkout.tsx';
import { HomePage } from './pages/home.tsx';
import { OrderPage } from './pages/order.tsx';
import { ProductPage } from './pages/product.tsx';
import type { Shop } from './shop.ts';
import { TEXT } from './text.ts';

export function App({ shop }: { readonly shop: Shop }): JSX.Element {
  const load = useCallback(async () => {
    const [store, cart] = await Promise.all([shop.store(), shop.cart()]);
    document.title = store.name;
    return { store, cart };
  }, [shop]);
  return (
    <Load load={load}>
      {({ cart, store }) => <Shell shop={shop} store={store} initialCart={cart} />}
    </Load>
  );
}

function Shell({
  shop,
  store,
  initialCart,
}: {
  readonly shop: Shop;
  readonly store: StorefrontStore;
  readonly initialCart: Cart | null;
}): JSX.Element {
  const [cart, setCart] = useState(initialCart);
  const path = usePath();
  const context = useMemo<ShopContext>(
    () => ({
      shop,
      store,
      cart,
      setCart,
      money: (amount) => formatMoney(amount, store.defaultLocale),
    }),
    [cart, shop, store],
  );
  return (
    <Context value={context}>
      <header className="bar">
        <strong>
          <Link to="/">{store.name}</Link>
        </strong>
        <CartLink />
      </header>
      <main>{pageAt(path)}</main>
    </Context>
  );
}

function CartLink(): JSX.Element {
  const { cart } = useShop();
  return <Link to="/cart">{TEXT.cartOf(cart?.itemCount ?? 0)}</Link>;
}

function pageAt(path: string): ReactNode {
  const [first = '', second = ''] = path.split('/').filter((part) => part !== '');
  switch (first) {
    case '':
      return <HomePage />;
    case 'products':
      return <ProductPage handle={decodeURIComponent(second)} />;
    case 'cart':
      return <CartPage />;
    case 'checkout':
      return second === 'return' ? <ReturnPage /> : <CheckoutPage />;
    case 'orders':
      return <OrderPage token={second} />;
    default:
      return <p>{TEXT.notFound}</p>;
  }
}

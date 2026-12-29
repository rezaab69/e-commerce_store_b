// @vitest-environment jsdom
// The shop as a shopper sees it, from the list to the order.
import type { StorefrontClient } from '@sb/sdk/storefront';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CART, CASH, fakeClient, PRODUCT, STORE } from '../test/fake-client.ts';
import { App } from './app.tsx';
import { Shop } from './shop.ts';

function open(path: string, answers: Partial<StorefrontClient> = {}): StorefrontClient {
  history.replaceState(null, '', path);
  const client = fakeClient(answers);
  render(<App shop={new Shop(client, localStorage, () => Promise.resolve())} />);
  return client;
}

const withCart = () => {
  localStorage.setItem('shop.cart', JSON.stringify({ id: CART.id, token: 'secret' }));
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe('the shop', () => {
  it('sells a lamp: list, product, cart, checkout, order', async () => {
    const client = open('/');
    fireEvent.click(await screen.findByRole('link', { name: 'Brass lamp' }));
    expect(await screen.findByRole('heading', { name: 'Brass lamp' })).toBeTruthy();
    // The first version that can be bought.
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Version' }).value).toBe(
      'var_2',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add to cart' }));
    fireEvent.click(await screen.findByRole('link', { name: 'Cart (1)' }));
    expect(await screen.findByRole('spinbutton', { name: 'Quantity of Brass lamp' })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Checkout' }));

    for (const [label, value] of [
      ['Email', 'ada@example.com'],
      ['Last name', 'Lovelace'],
      ['Address', 'Hauptstraße 1'],
      ['City', 'Berlin'],
      ['Postal code', '10115'],
    ] as const) {
      fireEvent.change(await screen.findByLabelText(label), { target: { value } });
    }
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Country' }).value).toBe('DE');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    const pay = await screen.findByRole('button', { name: 'Order for €53.90' });
    expect(client.updateCart).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({ email: 'ada@example.com' }) as unknown,
      }),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /terms/ }));
    fireEvent.click(pay);
    expect(await screen.findByRole('heading', { name: /Your order is #1001/ })).toBeTruthy();
    expect(location.pathname).toBe('/orders/order-token');
    expect(client.completeCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        body: {
          termsAccepted: true,
          expectedTotal: { amount: 5_390, currency: 'EUR' },
          paymentMethodId: CASH.id,
        },
      }),
    );
    expect(screen.getByRole('link', { name: 'Cart (0)' })).toBeTruthy();
  });

  it('makes the order when a shopper comes back from the provider', async () => {
    withCart();
    open('/checkout/return?payment=pays_1');
    expect(await screen.findByRole('heading', { name: /Your order is #1001/ })).toBeTruthy();
  });

  it('says so while a payment has no outcome', async () => {
    withCart();
    open('/checkout/return?payment=pays_1', {
      completeCheckout: () => Promise.resolve({ status: 'pending', order: null }),
    });
    expect(await screen.findByText(/no outcome yet/)).toBeTruthy();
  });

  it('changes the cart, and says what the API refuses', async () => {
    withCart();
    const client = open('/cart', {
      updateCartLine: () => Promise.reject(new Error('Only 2 are left.')),
    });
    const quantity = await screen.findByRole('spinbutton');
    fireEvent.change(quantity, { target: { value: '3' } });
    expect((await screen.findByRole('alert')).textContent).toBe('Only 2 are left.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Brass lamp' }));
    expect(await screen.findByText('Your cart is empty.')).toBeTruthy();
    expect(client.removeCartLine).toHaveBeenCalledTimes(1);
  });

  it('loads more products, and says when there is no way to deliver', async () => {
    const more = { ...PRODUCT, id: 'prod_2', title: 'Tin lamp', handle: 'tin-lamp' };
    const pages = [
      { data: [PRODUCT], page: { nextCursor: 'next', hasMore: true } },
      { data: [more], page: { nextCursor: null, hasMore: false } },
    ];
    open('/', {
      listStorefrontProducts: (request) =>
        Promise.resolve(pages[request?.query?.cursor === 'next' ? 1 : 0] ?? pages[0]!),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'More products' }));
    expect(await screen.findByRole('link', { name: 'Tin lamp' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More products' })).toBeNull();
    cleanup();

    withCart();
    open('/checkout', {
      listCartShippingRates: () => Promise.resolve({ status: 'no_zone', rates: [] }),
    });
    const form = (await screen.findByRole('button', { name: 'Continue' })).closest('form');
    if (form === null) throw new Error('No form');
    fireEvent.submit(form);
    expect(await screen.findByText(/does not deliver/)).toBeTruthy();
    expect(within(form).queryByRole('radio')).toBeNull();
  });

  it('tries again after a failure, and knows its addresses', async () => {
    let tries = 0;
    open('/nowhere', {
      getStorefrontStore: () => {
        tries += 1;
        return tries === 1 ? Promise.reject(new Error('Offline')) : Promise.resolve(STORE);
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('There is nothing at this address.')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Lamp Works' }));
    await waitFor(() => {
      expect(location.pathname).toBe('/');
    });
  });
});

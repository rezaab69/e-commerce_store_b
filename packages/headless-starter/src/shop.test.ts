import type { Cart, CreatedCart, StorefrontClient } from '@sb/sdk/storefront';
import { StoreApiError } from '@sb/sdk/storefront';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CART, CASH, fakeClient, ONLINE, TOTAL } from '../test/fake-client.ts';
import { type Kept, Shop } from './shop.ts';

const KEY = { params: { cartId: CART.id }, cartToken: 'secret' };

let values: Map<string, string>;
let kept: Kept;
const waited = vi.fn(() => Promise.resolve());

function shopWith(answers: Partial<StorefrontClient> = {}) {
  const client = fakeClient(answers);
  return { client, shop: new Shop(client, kept, waited) };
}

beforeEach(() => {
  values = new Map();
  kept = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
  waited.mockClear();
});

const withCart = () => values.set('shop.cart', JSON.stringify({ id: CART.id, token: 'secret' }));

const refusal = (status: number) => new StoreApiError('getCart', { status });

describe('the cart of this browser', () => {
  it('is made with the first thing added, and kept with its token', async () => {
    const created: CreatedCart = { ...CART, token: 'secret' };
    const { client, shop } = shopWith({ createCart: () => Promise.resolve(created) });
    await expect(shop.cart()).resolves.toBeNull();
    await expect(shop.add('var_1')).resolves.toEqual(CART);
    await expect(shop.cart()).resolves.toEqual(CART);
    expect(client.getCart).toHaveBeenCalledWith(KEY);
    await shop.add('var_1', 2);
    expect(client.addCartLine).toHaveBeenCalledWith({
      ...KEY,
      body: { variantId: 'var_1', quantity: 2 },
    });
  });

  it('starts again once it was ordered or is gone, and not when the API fails', async () => {
    withCart();
    const completed: Cart = { ...CART, status: 'completed' };
    await expect(
      shopWith({ getCart: () => Promise.resolve(completed) }).shop.cart(),
    ).resolves.toBeNull();
    expect(values.size).toBe(0);
    withCart();
    await expect(
      shopWith({ getCart: () => Promise.reject(refusal(404)) }).shop.cart(),
    ).resolves.toBeNull();
    withCart();
    await expect(
      shopWith({ getCart: () => Promise.reject(refusal(503)) }).shop.cart(),
    ).rejects.toThrow();
    expect(values.size).toBe(1);
  });

  it('takes a line out at none', async () => {
    withCart();
    const { client, shop } = shopWith();
    const line = { ...KEY, params: { ...KEY.params, lineId: 'line_1' } };
    await shop.setQuantity('line_1', 3);
    expect(client.updateCartLine).toHaveBeenCalledWith({ ...line, body: { quantity: 3 } });
    await shop.setQuantity('line_1', 0);
    expect(client.removeCartLine).toHaveBeenCalledWith(line);
  });

  it.each(['no json', '7', '{"id":"cart_1"}'])('ignores what it did not keep: %s', async (text) => {
    values.set('shop.cart', text);
    const { client, shop } = shopWith();
    await expect(shop.cart()).resolves.toBeNull();
    expect(client.getCart).not.toHaveBeenCalled();
    expect(() => shop.shipping()).toThrow('There is no cart yet.');
  });
});

describe('paying', () => {
  const payment = {
    total: TOTAL,
    termsAccepted: true,
    returnUrl: 'https://shop.example.com/checkout/return',
  };
  beforeEach(withCart);

  it('makes the order at once for a manual method, and forgets the cart', async () => {
    const { client, shop } = shopWith();
    await expect(shop.pay({ ...payment, method: CASH })).resolves.toEqual({
      kind: 'order',
      token: 'order-token',
    });
    expect(client.completeCheckout).toHaveBeenCalledWith({
      ...KEY,
      body: { termsAccepted: true, expectedTotal: TOTAL, paymentMethodId: CASH.id },
    });
    expect(values.size).toBe(0);
  });

  it('leads to the provider, and asks the API what happened there', async () => {
    const { client, shop } = shopWith();
    await expect(shop.pay({ ...payment, method: ONLINE })).resolves.toEqual({
      kind: 'redirect',
      url: 'https://bank.example.com/pay',
    });
    expect(values.size).toBe(1);
    await expect(shop.finish('?payment=pays_1&Status=OK')).resolves.toBe('order-token');
    expect(client.completeCheckout).toHaveBeenLastCalledWith({
      ...KEY,
      body: { paymentSessionId: 'pays_1', returnQuery: 'payment=pays_1&Status=OK' },
    });
  });

  it('asks again while the provider does not know, for a while', async () => {
    const pending = { status: 'pending', order: null } as const;
    const { client, shop } = shopWith({ completeCheckout: () => Promise.resolve(pending) });
    await expect(shop.finish('?payment=pays_1')).resolves.toBeNull();
    expect(client.completeCheckout).toHaveBeenCalledTimes(10);
    expect(waited).toHaveBeenCalledTimes(9);
    // The order may still come: the cart is what finds it.
    expect(values.size).toBe(1);
    await expect(shop.finish('?other=1')).rejects.toThrow('no payment');
  });
});

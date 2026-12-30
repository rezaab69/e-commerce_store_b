import { CART_PATHS, SAMPLE } from '@sb/theme-sdk/runtime';
import { describe, expect, it } from 'vitest';

import { createSampleCart } from './sample-cart.ts';

const [product] = SAMPLE.products;
const [variant] = product?.variants ?? [];
if (product === undefined || variant === undefined) throw new Error('The sample store is empty');
const variantId = variant.id;

/** A cart, and what it shows after a question; every path here is one of a cart. */
function cartOf() {
  const cart = createSampleCart();
  return (path: string, body: Readonly<Record<string, unknown>> = {}) => {
    const answer = cart.answer(path, body, 'en');
    if (answer?.cart === undefined || answer.cart === null) throw new Error(`No cart at ${path}`);
    return answer.cart;
  };
}

describe('createSampleCart', () => {
  it('starts empty, and cannot be checked out then', () => {
    expect(cartOf()(CART_PATHS.read)).toMatchObject({
      lines: [],
      itemCount: 0,
      total: '$0.00',
      checkoutReady: false,
    });
  });

  it('adds up what is added, and shows the product it is of', () => {
    const ask = cartOf();
    ask(CART_PATHS.add, { variantId, quantity: '1' });
    const shown = ask(CART_PATHS.add, { variantId, quantity: 2 });

    expect(shown).toMatchObject({ itemCount: 3, checkoutReady: true, announcement: '3' });
    expect(shown.lines).toHaveLength(1);
    expect(shown.lines[0]).toMatchObject({
      id: variantId,
      title: product.title,
      href: `/products/${product.handle}`,
      quantity: 3,
    });
    expect(shown.lines[0]?.total).toBe(shown.total);
  });

  it('changes a quantity, within what a line may hold, and removes a line at none', () => {
    const ask = cartOf();
    ask(CART_PATHS.add, { variantId, quantity: 1 });

    expect(ask(CART_PATHS.change, { lineId: variantId, quantity: 500 }).itemCount).toBe(99);
    expect(ask(CART_PATHS.change, { lineId: variantId, quantity: 'many' }).lines).toEqual([]);
  });

  it('leaves the cart alone when no line or variant is named', () => {
    const ask = cartOf();
    ask(CART_PATHS.add, { variantId, quantity: 1 });

    expect(ask(CART_PATHS.change, { quantity: 0 }).itemCount).toBe(1);
    expect(ask(CART_PATHS.add, { quantity: 1 }).itemCount).toBe(1);
  });

  it('keeps a note of the length a store keeps, and takes a code without a discount', () => {
    const ask = cartOf();

    expect(ask(CART_PATHS.note, { note: 'x'.repeat(600) }).note).toHaveLength(500);
    expect(ask(CART_PATHS.discount, { code: 'SAVE' })).toMatchObject({ discount: null });
    expect(ask(CART_PATHS.note, {}).note).toBe('');
  });

  it('has no answer for a path that is not the cart’s', () => {
    expect(createSampleCart().answer('/products/lamp', {}, 'en')).toBeNull();
  });
});

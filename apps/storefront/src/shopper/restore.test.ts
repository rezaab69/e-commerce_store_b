// The link of a recovery email (P6.3.2): the cart comes back into the browser with the offered code,
// and a link that no longer opens one takes nothing away.
import { ApiError } from '@sb/api-client';
import { manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { cartOfCookies } from './cart-cookie.ts';
import { restoreResponse, type RestoreScope } from './restore.ts';

const CART = 'cart_01jcz7m3k8e4rt5v6w7x8y9zab';
const TOKEN = 'a'.repeat(43);
const NOW = new Date('2026-12-25T10:00:00.000Z');

function refused(
  status: number,
  code: 'not_found' | 'conflict' | 'cart_locked' | 'discount_not_applicable',
): ApiError {
  const problem = { type: 'about:blank', title: code, status, code, detail: code };
  return new ApiError(`${String(status)} ${code}`, {
    kind: 'status',
    operationId: 'updateCart',
    status,
    problem: { ...problem, requestId: 'req_1', errors: [], meta: {} },
  });
}

async function follow(
  answers: { readonly cart?: Error; readonly discount?: Error } = {},
  { cart = CART, token = TOKEN, query = '' } = {},
) {
  const asked: string[] = [];
  const failures: unknown[] = [];
  const answer = (what: string, failure: Error | undefined) => {
    asked.push(what);
    return failure === undefined
      ? Promise.resolve({ expiresAt: '2027-01-24T10:00:00.000Z' })
      : Promise.reject(failure);
  };
  const response = await restoreResponse({
    request: new Request(`https://lamps.example.com/cart/restore/${cart}/${token}${query}`),
    cart,
    token,
    // Verified boundary: the answer's expiry is all that is read of it.
    api: (() => ({
      updateCart: () => answer('cart', answers.cart),
      applyCartDiscountCode: ({ body }: { readonly body: { readonly code: string } }) =>
        answer(`code ${body.code}`, answers.discount),
    })) as unknown as RestoreScope['api'],
    clock: manualClock(NOW),
    secure: true,
    keepMs: 60_000,
    onFailure: (error) => failures.push(error),
  });
  const [cookie] = response.headers.getSetCookie();
  return {
    asked,
    failures,
    location: response.headers.get('location'),
    status: response.status,
    headers: response.headers,
    kept: cookie === undefined ? null : cartOfCookies(cookie.split(';')[0] ?? '', true),
  };
}

describe('the link back to a checkout that was left (CHK-010)', () => {
  it('puts the cart into the browser, applies the code and leads to the checkout', async () => {
    const followed = await follow({}, { query: '?code=BACK' });

    expect(followed).toMatchObject({
      status: 303,
      location: '/checkout',
      asked: ['cart', 'code BACK'],
      kept: { cartId: CART, token: TOKEN },
      failures: [],
    });
    expect(followed.headers.get('referrer-policy')).toBe('no-referrer');
    expect(followed.headers.get('cache-control')).toBe('private, no-store');
  });

  it('opens the cart also when the code does not apply any more, or cannot be asked for', async () => {
    const discount = refused(422, 'discount_not_applicable');
    expect(await follow({ discount }, { query: '?code=BACK' })).toMatchObject({
      location: '/checkout',
      kept: { cartId: CART },
      failures: [],
    });
    const away = new Error('ECONNREFUSED');
    expect(await follow({ discount: away }, { query: '?code=BACK' })).toMatchObject({
      location: '/checkout',
      failures: [away],
    });
    const tooLong = await follow({}, { query: `?code=${'x'.repeat(51)}` });
    expect(tooLong.asked).toEqual(['cart']);
  });

  it('leads on to a payment that is under way', async () => {
    expect(await follow({ cart: refused(409, 'cart_locked') })).toMatchObject({
      location: '/checkout',
      kept: { cartId: CART },
    });
  });

  it.each([
    ['was deleted', { cart: refused(404, 'not_found') }],
    ['was bought', { cart: refused(409, 'conflict') }],
  ])('keeps the browser’s own cart when that one %s', async (_what, answers) => {
    expect(await follow(answers)).toMatchObject({ location: '/cart', kept: null, failures: [] });
  });

  it('is no address for anything else, and says when the API is away', async () => {
    expect(await follow({}, { token: 'short' })).toMatchObject({ location: '/cart', asked: [] });
    expect(await follow({}, { cart: 'cart_x' })).toMatchObject({ location: '/cart', asked: [] });
    const away = new Error('ECONNREFUSED');
    expect(await follow({ cart: away })).toMatchObject({ location: '/cart', failures: [away] });
  });
});

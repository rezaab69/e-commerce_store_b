import { type AppError, appError, err, notFoundError, ok, type Result, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { PaymentSession } from '../../payments/index.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { cartTestbed } from '../test-support/testbed.ts';
import { CartLocks } from './locks.ts';

const SESSION = '0193a9c4-1a2b-7c3d-8e4f-00000000a001' as Uuid;
const OTHER = '0193a9c4-1a2b-7c3d-8e4f-00000000a002' as Uuid;
const STORE: StoreContext = {
  storeId: '0193a9c4-1a2b-7c3d-8e4f-00000000b001' as Uuid,
  actor: { kind: 'system', task: 'test' },
};

async function locked(
  answer: Result<Partial<PaymentSession>, AppError>,
  meanwhile?: () => void,
  isReturned = false,
) {
  const bed = cartTestbed();
  const created = await bed.useCases.create({
    currencyCode: 'EUR',
    lines: [],
    note: null,
    attributes: [],
  });
  if (!created.ok) throw new Error('Not created');
  const cartId = created.value.view.cart.id;
  const freed: string[] = [];
  const free = (what: string) => {
    freed.push(what);
    return Promise.resolve();
  };
  const locks = new CartLocks({
    clock: { now: () => bed.now() },
    units: { run: (_context, fn) => fn() },
    carts: () => bed.carts,
    payments: {
      isReturned: () => Promise.resolve(isReturned),
      cancel: () => {
        meanwhile?.();
        return Promise.resolve(answer as Result<PaymentSession, AppError>);
      },
    },
    stock: { release: (_cartId, as) => free(`stock ${as}`) },
    discounts: { release: () => free('discount') },
  });
  await locks.lock(cartId, { paymentSessionId: SESSION }, bed.now());
  const status = () => bed.carts.carts.get(cartId)?.status;
  return { bed, cartId, freed, locks, status };
}

describe('a cart being paid for (commerce flows §3, §6)', () => {
  it('opens again with its stock and discount free, once its payment is given up', async () => {
    const { cartId, freed, locks, status } = await locked(ok({ status: 'canceled' }));

    expect(await locks.release(STORE, cartId, { as: 'expired' })).toEqual(ok(null));

    expect(status()).toBe('active');
    expect(freed).toEqual(['stock expired', 'discount']);
    expect(await locks.release(STORE, cartId, { as: 'released' })).toEqual(ok(null));
    expect(freed).toHaveLength(2);
  });

  it('opens again although it was paid, once the money went back', async () => {
    const paid = err(appError('conflict', 'Captured'));
    const { cartId, freed, locks, status } = await locked(paid, undefined, true);

    expect(await locks.release(STORE, cartId, { as: 'released' })).toEqual(ok(null));
    expect(status()).toBe('active');
    expect(freed).toEqual(['stock released', 'discount']);
  });

  it('stays closed once it is paid, while the provider is away, or while someone asks it', async () => {
    const busy = appError('conflict', 'Busy', { meta: { reason: 'payment_busy' } });
    const away = appError('provider_unavailable', 'Away');
    const cases: [Result<Partial<PaymentSession>, AppError>, object][] = [
      [ok({ status: 'authorized' }), { code: 'cart_locked', meta: { reason: 'paid' } }],
      [err(appError('conflict', 'Captured')), { code: 'cart_locked' }],
      [err(busy), busy],
      [err(away), away],
    ];
    for (const [answer, error] of cases) {
      const { cartId, freed, locks, status } = await locked(answer);
      expect(await locks.release(STORE, cartId, { as: 'released' })).toMatchObject({ error });
      expect(status()).toBe('locked');
      expect(freed).toEqual([]);
    }
  });

  it('opens when the payment was never opened, or the provider refuses to act on it', async () => {
    for (const error of [notFoundError('Payment session'), appError('payment_failed', 'No')]) {
      const { cartId, locks, status } = await locked(err(error));
      expect(await locks.release(STORE, cartId, { as: 'released' })).toEqual(ok(null));
      expect(status()).toBe('active');
    }
  });

  it('leaves a cart alone that waits for another payment by now', async () => {
    const own = await locked(ok({ status: 'canceled' }));
    await own.locks.release(STORE, own.cartId, { as: 'released', paymentSessionId: OTHER });
    expect(own.status()).toBe('locked');

    const raced = await locked(ok({ status: 'canceled' }), () => {
      const cart = raced.bed.carts.carts.get(raced.cartId);
      raced.bed.carts.carts.set(raced.cartId, {
        ...cart!,
        snapshot: { paymentSessionId: OTHER },
      });
    });
    await raced.locks.release(STORE, raced.cartId, { as: 'released' });
    expect(raced.status()).toBe('locked');
    expect(raced.freed).toEqual([]);
  });

  it('is found by the sweep when its payment is over, and ends as an order', async () => {
    const { bed, cartId, locks, status } = await locked(ok({ status: 'canceled' }));
    expect(await locks.overdue(bed.now(), 10)).toEqual([]);
    const before = new Date(bed.now().getTime() + 1);
    expect(await locks.overdue(before, 10)).toEqual([{ cartId, paymentSessionId: SESSION }]);

    await locks.complete(cartId);
    expect(status()).toBe('completed');
    expect(await locks.overdue(before, 10)).toEqual([]);
  });
});

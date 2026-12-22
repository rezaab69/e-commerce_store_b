// The cart use cases over memory (unit tests): carts and lines in maps, variants and stock the test
// sets, a clock it moves, and tokens that are their own hash.
import type { Uuid } from '@sb/core';

import { CartUseCases } from '../application/carts.ts';
import { CartCleanup } from '../application/cleanup.ts';
import type {
  CartChange,
  CartRecord,
  CartRepository,
  CartVariant,
  SeenState,
} from '../application/ports.ts';
import type { CartLineRecord, CartProperty, LiveStock } from '../domain/cart.ts';

const START = new Date('2026-12-01T10:00:00.000Z');

function uuid(n: number): Uuid {
  return `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid;
}

interface StoredCart extends CartRecord {
  readonly email: string | null;
}

class MemoryCarts implements CartRepository {
  readonly carts = new Map<Uuid, StoredCart>();
  readonly stored = new Map<Uuid, CartLineRecord & { readonly cartId: Uuid }>();
  locks = 0;
  seenWrites = 0;

  find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<CartRecord | null> {
    if (lock) this.locks += 1;
    return Promise.resolve(this.carts.get(id) ?? null);
  }

  claimable(customerId: Uuid, deviceCartId: Uuid | null): Promise<readonly CartRecord[]> {
    return Promise.resolve(
      [...this.carts.values()]
        .filter(
          (cart) =>
            cart.status === 'active' &&
            (cart.customerId === customerId || cart.id === deviceCartId),
        )
        .toSorted((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()),
    );
  }

  deleteCart(id: Uuid): Promise<void> {
    this.carts.delete(id);
    for (const line of this.lines_(id)) this.stored.delete(line.id);
    return Promise.resolve();
  }

  lines_(cartId: Uuid): (CartLineRecord & { readonly cartId: Uuid })[] {
    return [...this.stored.values()]
      .filter((line) => line.cartId === cartId)
      .sort((a, b) => a.position - b.position);
  }

  lines(cartId: Uuid): Promise<readonly CartLineRecord[]> {
    return Promise.resolve(this.lines_(cartId));
  }

  insertCart(record: CartRecord): Promise<void> {
    this.carts.set(record.id, { ...record, email: null });
    return Promise.resolve();
  }

  updateCart(id: Uuid, change: CartChange): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) this.carts.set(id, { ...cart, ...change });
    return Promise.resolve();
  }

  touch(id: Uuid, expiresAt: Date): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) this.carts.set(id, { ...cart, expiresAt });
    return Promise.resolve();
  }

  insertLine(cartId: Uuid, line: CartLineRecord): Promise<void> {
    this.stored.set(line.id, { ...line, cartId });
    return Promise.resolve();
  }

  updateLine(
    lineId: Uuid,
    change: { readonly quantity?: number; readonly properties?: readonly CartProperty[] },
  ): Promise<void> {
    const line = this.stored.get(lineId);
    if (line !== undefined) this.stored.set(lineId, { ...line, ...change });
    return Promise.resolve();
  }

  deleteLine(lineId: Uuid): Promise<void> {
    this.stored.delete(lineId);
    return Promise.resolve();
  }

  saveSeen(seen: readonly SeenState[]): Promise<void> {
    this.seenWrites += seen.length;
    for (const { lineId, ...state } of seen) {
      const line = this.stored.get(lineId);
      if (line !== undefined) this.stored.set(lineId, { ...line, ...state });
    }
    return Promise.resolve();
  }

  deleteExpired(now: Date, withEmailBefore: Date, limit: number): Promise<number> {
    let deleted = 0;
    for (const cart of [...this.carts.values()]) {
      if (deleted >= limit) break;
      if (cart.status !== 'active' && cart.status !== 'expired') continue;
      const expired = cart.expiresAt.getTime() < now.getTime();
      if (cart.email !== null && expired && cart.status === 'active') {
        this.carts.set(cart.id, { ...cart, status: 'expired' });
      }
      const gone =
        (cart.email === null && expired) || cart.expiresAt.getTime() < withEmailBefore.getTime();
      if (!gone) continue;
      this.carts.delete(cart.id);
      for (const line of this.lines_(cart.id)) this.stored.delete(line.id);
      deleted += 1;
    }
    return Promise.resolve(deleted);
  }
}

export interface CartTestbed {
  readonly useCases: CartUseCases;
  readonly cleanup: CartCleanup;
  readonly carts: MemoryCarts;
  /** Sets or removes (with `undefined`) a variant shoppers can buy. */
  readonly variants: Map<Uuid, CartVariant>;
  readonly stock: Map<Uuid, LiveStock>;
  /** A new variant on sale at `priceAmount`, unlimited unless `stock` says. */
  addVariant(priceAmount: number, stock?: LiveStock): Uuid;
  /** Moves the clock on. */
  advance(ms: number): void;
  now(): Date;
}

export function cartTestbed(): CartTestbed {
  let now = START;
  let next = 1;
  const carts = new MemoryCarts();
  const variants = new Map<Uuid, CartVariant>();
  const stock = new Map<Uuid, LiveStock>();
  const clock = { now: () => new Date(now) };
  const ids = { next: () => uuid(next++) };
  let tokens = 0;
  const deps = {
    clock,
    ids,
    carts: () => carts,
    catalog: {
      cartVariants: (wanted: readonly Uuid[]) =>
        Promise.resolve(
          new Map(
            wanted.flatMap((id) => {
              const variant = variants.get(id);
              return variant === undefined ? [] : [[id, variant] as const];
            }),
          ),
        ),
    },
    stock: {
      stockOf: (wanted: readonly Uuid[]) =>
        Promise.resolve(
          new Map(
            wanted.flatMap((id) =>
              variants.has(id) ? [[id, stock.get(id) ?? { available: 0, limited: false }]] : [],
            ),
          ),
        ),
    },
    taxes: {
      beforeDestination: () =>
        Promise.resolve({ pricesIncludeTax: false, taxShipping: false, rates: [] }),
    },
    tokens: {
      create: () => `token-${String((tokens += 1)).padStart(37, '0')}`,
      hash: (token: string) => `hash:${token}`,
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- a test double without secrets: infrastructure/cart-tokens.ts compares in constant time
      matches: (token: string, hash: string) => hash === `hash:${token}`,
    },
    lifetimeDays: 30,
  };
  return {
    useCases: new CartUseCases(deps),
    cleanup: new CartCleanup({ clock, carts: () => carts, lifetimeDays: 30 }),
    carts,
    variants,
    stock,
    addVariant(priceAmount, level) {
      const id = ids.next();
      variants.set(id, {
        id,
        productId: uuid(9_000 + next),
        productHandle: `product-${String(next)}`,
        productTitle: 'Shirt',
        title: 'M',
        sku: null,
        optionValues: ['M'],
        priceAmount,
        taxable: true,
        compareAtAmount: null,
        imageId: null,
      });
      if (level !== undefined) stock.set(id, level);
      return id;
    },
    advance(ms) {
      now = new Date(now.getTime() + ms);
    },
    now: () => new Date(now),
  };
}

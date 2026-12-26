// The cart use cases over memory (unit tests): carts and lines in maps, variants and stock the test
// sets, a clock it moves, and tokens that are their own hash.
import { appError, err, money, ok, type Uuid } from '@sb/core';

import { multiplyMoney, sumMoney } from '@sb/pricing';

import type { Basket, DiscountRefusal, EvaluatedDiscount } from '../../discounts/index.ts';
import type { ShippingQuote } from '../../shipping/index.ts';
import { CartUseCases } from '../application/carts.ts';
import { PreparedCartLinks, PreparedCarts } from '../application/prepared.ts';
import { CartCleanup } from '../application/cleanup.ts';
import type {
  CartChange,
  CartDependencies,
  CartRecord,
  CartRepository,
  CartVariant,
  SeenState,
} from '../application/ports.ts';
import type { LockedCart } from '../application/locks.ts';
import type { CheckoutSnapshot } from '../domain/checkout.ts';
import type { CartLineRecord, CartProperty, LiveStock } from '../domain/cart.ts';

const START = new Date('2026-12-01T10:00:00.000Z');

function uuid(n: number): Uuid {
  return `0193a9c4-1a2b-7c3d-8e4f-${n.toString(16).padStart(12, '0')}` as Uuid;
}

class MemoryCarts implements CartRepository {
  readonly carts = new Map<Uuid, CartRecord>();
  readonly stored = new Map<Uuid, CartLineRecord & { readonly cartId: Uuid }>();
  readonly lockedUntil = new Map<Uuid, Date>();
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
            !cart.isPrepared &&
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
    this.carts.set(record.id, record);
    return Promise.resolve();
  }

  updateCart(id: Uuid, change: CartChange): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) this.carts.set(id, { ...cart, ...change });
    return Promise.resolve();
  }

  lock(id: Uuid, snapshot: CheckoutSnapshot, until: Date): Promise<void> {
    const cart = this.carts.get(id);
    if (cart?.status === 'active') {
      this.carts.set(id, { ...cart, status: 'locked', snapshot });
      this.lockedUntil.set(id, until);
    }
    return Promise.resolve();
  }

  unlock(id: Uuid): Promise<void> {
    const cart = this.carts.get(id);
    if (cart?.status === 'locked') {
      this.carts.set(id, { ...cart, status: 'active', snapshot: null });
      this.lockedUntil.delete(id);
    }
    return Promise.resolve();
  }

  complete(id: Uuid, now: Date): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) {
      this.carts.set(id, { ...cart, status: 'completed', snapshot: null, updatedAt: now });
      this.lockedUntil.delete(id);
    }
    return Promise.resolve();
  }

  overdue(before: Date): Promise<readonly LockedCart[]> {
    return Promise.resolve(
      [...this.lockedUntil]
        .filter(([, until]) => until < before)
        .flatMap(([cartId]) => {
          const snapshot = this.carts.get(cartId)?.snapshot;
          return snapshot ? [{ cartId, paymentSessionId: snapshot.paymentSessionId }] : [];
        }),
    );
  }

  touch(id: Uuid, expiresAt: Date): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) this.carts.set(id, { ...cart, expiresAt });
    return Promise.resolve();
  }

  opened(id: Uuid, now: Date): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) this.carts.set(id, { ...cart, recoveryOpenedAt: now });
    return Promise.resolve();
  }

  setLinkToken(id: Uuid, recoveryTokenHash: string): Promise<void> {
    const cart = this.carts.get(id);
    if (cart !== undefined) this.carts.set(id, { ...cart, recoveryTokenHash });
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
  readonly prepared: PreparedCarts;
  readonly links: PreparedCartLinks;
  readonly cleanup: CartCleanup;
  readonly carts: MemoryCarts;
  /** Sets or removes (with `undefined`) a variant shoppers can buy. */
  readonly variants: Map<Uuid, CartVariant>;
  readonly stock: Map<Uuid, LiveStock>;
  /**
   * Percentages by code, in upper case, with the subtotal they need: a stand-in for the discounts
   * module, whose own rules its tests prove.
   */
  /** Percentages without a code; those that do not combine give way to a code. */
  readonly automatic: { bps: number; combines: boolean }[];
  readonly discounts: Map<string, { readonly bps: number; readonly minimum: number }>;
  /** Units each cart holds of each variant, while it is locked. */
  readonly held: Map<Uuid, ReadonlyMap<Uuid, number>>;
  /** Rates offered to Germany, above a minimum of goods; nowhere else is shipped to. */
  readonly rates: { code: string; amount: number; minimum: number }[];
  /** The tax rates of Germany; none elsewhere. */
  readonly taxRates: { name: string; rate: string }[];
  readonly events: string[];
  /** A new variant on sale at `priceAmount`, unlimited unless `stock` says. */
  addVariant(
    priceAmount: number,
    stock?: LiveStock,
    details?: Partial<Pick<CartVariant, 'requiresShipping' | 'weightGrams' | 'taxable'>>,
  ): Uuid;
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
  const automatic: { bps: number; combines: boolean }[] = [];
  const discounts = new Map<string, { readonly bps: number; readonly minimum: number }>();
  const refusalOf = (code: string, basket: Basket): DiscountRefusal | null => {
    const discount = discounts.get(code.toUpperCase());
    if (discount === undefined) return { reason: 'not_found' };
    const subtotal = sumMoney(
      basket.currency,
      basket.lines.map(({ unitPrice, quantity }) => multiplyMoney(unitPrice, quantity)),
    );
    return subtotal.amount < discount.minimum
      ? { reason: 'minimum_subtotal', minimum: money(discount.minimum, basket.currency) }
      : null;
  };
  const held = new Map<Uuid, ReadonlyMap<Uuid, number>>();
  const rates: { code: string; amount: number; minimum: number }[] = [];
  const taxRates: { name: string; rate: string }[] = [];
  const events: string[] = [];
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
    discounts: {
      evaluate: (codes: readonly string[], basket: Basket) =>
        Promise.resolve(
          codes
            .map((code): EvaluatedDiscount => {
              const refusal = refusalOf(code, basket);
              const percentageBps = discounts.get(code)?.bps ?? 0;
              const base = { code, title: '' };
              return {
                ...base,
                id: refusal?.reason === 'not_found' ? null : uuid(0xd1),
                kind: refusal?.reason === 'not_found' ? null : 'percentage',
                refusal,
                pricing:
                  refusal === null
                    ? { ...base, id: code, kind: 'percentage', percentageBps, target: 'order' }
                    : null,
              };
            })
            .concat(
              automatic
                .filter(
                  ({ combines }) =>
                    combines || !codes.some((code) => refusalOf(code, basket) === null),
                )
                .map(({ bps: percentageBps }, index) => {
                  const base = { code: null, title: 'Sale' };
                  const id = uuid(0xd2 + index);
                  return {
                    ...base,
                    id,
                    kind: 'percentage',
                    refusal: null,
                    pricing: { ...base, id, kind: 'percentage', percentageBps, target: 'order' },
                  };
                }),
            ),
        ),
      check: (code: string, basket: Basket) => {
        const refusal = refusalOf(code, basket);
        return Promise.resolve(
          refusal === null
            ? ok(code.toUpperCase())
            : err(
                appError('discount_not_applicable', 'It does not apply.', {
                  meta: { reason: refusal.reason },
                }),
              ),
        );
      },
    },
    taxes: {
      beforeDestination: () =>
        Promise.resolve({ pricesIncludeTax: false, taxShipping: false, rates: [], place: null }),
      forSale: ({ shipping, billing }: Parameters<CartDependencies['taxes']['forSale']>[0]) => {
        const place = shipping ?? billing ?? { countryCode: 'DE', regionCode: '' };
        return Promise.resolve({
          pricesIncludeTax: false,
          taxShipping: false,
          rates: place.countryCode === 'DE' ? taxRates : [],
          place,
        });
      },
    },
    holds: { heldBy: (cartId: Uuid) => Promise.resolve(held.get(cartId) ?? new Map()) },
    shipping: {
      quote: (
        _lines: unknown,
        merchandise: number,
        { countryCode }: { readonly countryCode: string },
      ): Promise<ShippingQuote> => {
        if (countryCode !== 'DE') {
          return Promise.resolve({ kind: 'unavailable', reason: 'no_zone' });
        }
        const offered = rates
          .filter(({ minimum }) => merchandise >= minimum)
          .map(({ code, amount }) => ({
            code,
            name: code,
            amount,
            deliveryEstimate: '',
            method: 'shipping' as const,
            instructions: '',
          }));
        return Promise.resolve(
          offered.length === 0
            ? { kind: 'unavailable', reason: 'no_rate' }
            : { kind: 'rates', rates: offered },
        );
      },
    },
    events: {
      checkoutStarted: (cartId: Uuid) => {
        events.push(`checkout.started ${cartId}`);
        return Promise.resolve();
      },
      checkoutAbandoned: (cartId: Uuid) => {
        events.push(`checkout.abandoned ${cartId}`);
        return Promise.resolve();
      },
    },
    tokens: {
      create: () => `token-${String((tokens += 1)).padStart(37, '0')}`,
      hash: (token: string) => `hash:${token}`,
      // nosemgrep: ajinabraham.njsscan.crypto.timing_attack_node.node_timing_attack -- a test double without secrets: infrastructure/cart-tokens.ts compares in constant time
      matches: (token: string, hash: string) => hash === `hash:${token}`,
    },
    lifetimeDays: 30,
  };
  const useCases = new CartUseCases(deps);
  const links = new PreparedCartLinks({ ...deps, linkToken: (cartId) => `link-${cartId}` });
  return {
    useCases,
    links,
    prepared: new PreparedCarts({ ...deps, views: useCases, links }),
    cleanup: new CartCleanup({ clock, carts: () => carts, lifetimeDays: 30 }),
    carts,
    variants,
    stock,
    discounts,
    automatic,
    held,
    rates,
    taxRates,
    events,
    addVariant(priceAmount, level, details = {}) {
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
        requiresShipping: true,
        weightGrams: 100,
        ...details,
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

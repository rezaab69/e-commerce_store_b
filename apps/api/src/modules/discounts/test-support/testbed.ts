// The discount use cases over memory, for unit tests (testing strategy §7). The locks, the
// constraints and the conditional update are proven against PostgreSQL by discounts.int.test.ts.
import { appError, createUuidV7Generator, err, manualClock, ok, type Uuid } from '@sb/core';

import { DiscountUseCases } from '../application/discounts.ts';
import type {
  CodeBatch,
  DiscountCodeRepository,
  DiscountDependencies,
  DiscountRepository,
  Redeemer,
  Redemption,
} from '../application/ports.ts';
import { CartDiscounts, DiscountRedemptions } from '../application/redeeming.ts';
import { UniqueCodeUseCases } from '../application/unique-codes.ts';
import { type Discount, isAutomatic, stateOf } from '../domain/discount.ts';
import { randomText } from '../infrastructure/random-text.ts';

type StoredRedemption = Redemption & { readonly orderId: Uuid | null };

class MemoryDiscounts implements DiscountRepository {
  readonly stored = new Map<Uuid, Discount>();
  readonly redemptions = new Map<Uuid, StoredRedemption>();

  #taken({ id, code }: Discount): boolean {
    return [...this.stored.values()].some(
      (other) => code !== '' && other.id !== id && other.code.toLowerCase() === code.toLowerCase(),
    );
  }

  #count(id: Uuid, by: number): void {
    const discount = this.stored.get(id);
    if (discount === undefined) return;
    this.stored.set(id, { ...discount, usedCount: discount.usedCount + by });
  }

  list: DiscountRepository['list'] = ({ limit, sort, after, search, state, now, automatic }) => {
    const sign = sort.direction === 'asc' ? 1 : -1;
    const text = search?.toLowerCase();
    const found = [...this.stored.values()]
      .filter((discount) => state === null || stateOf(discount, now) === state)
      .filter((discount) => automatic === null || isAutomatic(discount) === automatic)
      .filter(
        ({ code, title }) => text === undefined || `${code}\n${title}`.toLowerCase().includes(text),
      )
      .toSorted((a, b) => sign * (a[sort.field].getTime() - b[sort.field].getTime()))
      .filter(
        (discount) =>
          after === null || sign * (discount[sort.field].getTime() - after.value.getTime()) > 0,
      );
    return Promise.resolve(found.slice(0, limit));
  };
  find = (id: Uuid) => Promise.resolve(this.stored.get(id) ?? null);
  findByCode = (code: string) =>
    Promise.resolve(
      [...this.stored.values()].find(
        (discount) => discount.code.toLowerCase() === code.toLowerCase(),
      ) ?? null,
    );
  automatic = (now: Date) =>
    Promise.resolve(
      [...this.stored.values()]
        .filter((discount) => isAutomatic(discount) && stateOf(discount, now) === 'active')
        .toSorted((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1)),
    );
  countAutomatic = (except: Uuid | null) =>
    Promise.resolve(
      [...this.stored.values()].filter(
        (discount) => isAutomatic(discount) && discount.enabled && discount.id !== except,
      ).length,
    );
  insert = (discount: Discount) => {
    if (this.#taken(discount)) return Promise.resolve(false);
    this.stored.set(discount.id, discount);
    return Promise.resolve(true);
  };
  update = (discount: Discount) => this.insert(discount);
  delete = (id: Uuid) => {
    this.stored.delete(id);
    return Promise.resolve();
  };
  usesOf = (discountId: Uuid, { cartId, customerId, email }: Redeemer) => {
    const uses = [...this.redemptions.values()].filter((use) => use.discountId === discountId);
    return Promise.resolve({
      own: uses.some((use) => use.cartId === cartId),
      byCustomer: uses.filter(
        (use) =>
          use.cartId !== cartId &&
          ((customerId !== null && use.customerId === customerId) ||
            (email !== null && use.email === email)),
      ).length,
    });
  };
  take = (id: Uuid) => {
    const discount = this.stored.get(id);
    const limit = discount?.usageLimit ?? null;
    if (discount === undefined || (limit !== null && discount.usedCount >= limit)) {
      return Promise.resolve(false);
    }
    this.#count(id, 1);
    return Promise.resolve(true);
  };
  insertRedemption = (redemption: Redemption) => {
    this.redemptions.set(redemption.id, { ...redemption, orderId: null });
    return Promise.resolve();
  };
  updateRedemption = (change: Omit<Redemption, 'id'>) => {
    for (const [id, use] of this.redemptions) {
      if (use.discountId === change.discountId && use.cartId === change.cartId) {
        this.redemptions.set(id, { ...use, ...change });
      }
    }
    return Promise.resolve();
  };
  assignOrder = (cartId: Uuid, orderId: Uuid, customerId: Uuid | null) => {
    for (const [id, use] of this.redemptions) {
      if (use.cartId !== cartId || use.orderId !== null) continue;
      this.redemptions.set(id, { ...use, orderId, customerId });
    }
    return Promise.resolve();
  };

  release = (cartId: Uuid) => {
    for (const [id, use] of this.redemptions) {
      if (use.cartId !== cartId || use.orderId !== null) continue;
      this.redemptions.delete(id);
      this.#count(use.discountId, -1);
    }
    return Promise.resolve();
  };
}

class MemoryCodes implements DiscountCodeRepository {
  readonly codes = new Map<string, { id: Uuid; batchId: Uuid; discountId: Uuid; code: string }>();
  readonly #batches = new Map<Uuid, CodeBatch>();
  readonly #redemptions: MemoryDiscounts['redemptions'];

  constructor(redemptions: MemoryDiscounts['redemptions']) {
    this.#redemptions = redemptions;
  }

  #usedBy(id: Uuid): Uuid | null {
    return [...this.#redemptions.values()].find(({ codeId }) => codeId === id)?.cartId ?? null;
  }

  #of(batchId: Uuid) {
    return [...this.codes.values()]
      .filter((row) => row.batchId === batchId)
      .map((row) => ({ ...row, usedBy: this.#usedBy(row.id) }));
  }

  find = (code: string) => {
    const row = this.codes.get(code.toLowerCase());
    return Promise.resolve(row === undefined ? null : { ...row, usedBy: this.#usedBy(row.id) });
  };
  countOf = (discountId: Uuid) =>
    Promise.resolve([...this.codes.values()].filter((row) => row.discountId === discountId).length);
  insertBatch = (batch: CodeBatch) => {
    this.#batches.set(batch.id, batch);
    return Promise.resolve();
  };
  add: DiscountCodeRepository['add'] = ({ id: batchId, discountId }, codes) => {
    const fresh = codes.filter(({ code }) => !this.codes.has(code.toLowerCase()));
    for (const { id, code } of fresh) {
      this.codes.set(code.toLowerCase(), { id, batchId, discountId, code });
    }
    return Promise.resolve(fresh.length);
  };
  batches = (discountId: Uuid) =>
    Promise.resolve(
      [...this.#batches.values()]
        .filter((batch) => batch.discountId === discountId)
        .toReversed()
        .map((batch) => {
          const codes = this.#of(batch.id);
          return {
            ...batch,
            codes: codes.length,
            used: codes.filter(({ usedBy }) => usedBy !== null).length,
          };
        }),
    );
  batch = (discountId: Uuid, id: Uuid) => {
    const batch = this.#batches.get(id);
    return Promise.resolve(batch?.discountId === discountId ? batch : null);
  };
  codesOf = (batchId: Uuid) => Promise.resolve(this.#of(batchId));
  withdraw = (batchId: Uuid) => {
    for (const { code, usedBy } of this.#of(batchId)) {
      if (usedBy === null) this.codes.delete(code.toLowerCase());
    }
    if (this.#of(batchId).length === 0) this.#batches.delete(batchId);
    return Promise.resolve();
  };
}

export interface DiscountTestbed {
  readonly unique: UniqueCodeUseCases;
  readonly clock: ReturnType<typeof manualClock>;
  readonly ids: DiscountDependencies['ids'];
  /** What the store's plan includes. */
  readonly plan: { advanced: boolean };
  readonly repository: MemoryDiscounts;
  readonly products: Map<Uuid, string>;
  readonly collections: Map<Uuid, string>;
  /** The collections of each product. */
  readonly memberships: Map<Uuid, ReadonlySet<Uuid>>;
  readonly segments: Map<Uuid, string>;
  readonly customers: Map<Uuid, string>;
  /** The segments of each customer. */
  readonly inSegments: Map<Uuid, ReadonlySet<Uuid>>;
  readonly useCases: DiscountUseCases;
  readonly cart: CartDiscounts;
  readonly redemptions: DiscountRedemptions;
}

export function discountTestbed(): DiscountTestbed {
  const clock = manualClock(new Date('2026-12-22T10:00:00.000Z'));
  const ids = createUuidV7Generator({ clock });
  const repository = new MemoryDiscounts();
  const codes = new MemoryCodes(repository.redemptions);
  const products = new Map<Uuid, string>();
  const collections = new Map<Uuid, string>();
  const memberships = new Map<Uuid, ReadonlySet<Uuid>>();
  const segments = new Map<Uuid, string>();
  const customers = new Map<Uuid, string>();
  const inSegments = new Map<Uuid, ReadonlySet<Uuid>>();
  const among = (titles: ReadonlyMap<Uuid, string>, wanted: readonly Uuid[]) =>
    Promise.resolve(new Map([...titles].filter(([id]) => wanted.includes(id))));
  const plan = { advanced: true };
  const deps: DiscountDependencies = {
    advanced: () =>
      Promise.resolve(
        plan.advanced
          ? ok(undefined)
          : err(appError('plan_limit_exceeded', 'The plan does not include this.')),
      ),
    clock,
    ids,
    discounts: () => repository,
    codes: () => codes,
    random: randomText,
    catalog: {
      productTitles: (wanted) => among(products, wanted),
      collectionTitles: (wanted) => among(collections, wanted),
      membershipsOf: (wanted) =>
        Promise.resolve(new Map([...memberships].filter(([id]) => wanted.includes(id)))),
    },
    audience: {
      segmentNames: (wanted) => among(segments, wanted),
      customerNames: (wanted) => among(customers, wanted),
      segmentsOf: (customerId, wanted) =>
        Promise.resolve(
          new Set([...(inSegments.get(customerId) ?? [])].filter((id) => wanted.includes(id))),
        ),
    },
  };
  return {
    plan,
    segments,
    customers,
    inSegments,
    clock,
    ids,
    repository,
    products,
    collections,
    memberships,
    useCases: new DiscountUseCases(deps),
    unique: new UniqueCodeUseCases(deps),
    cart: new CartDiscounts(deps),
    redemptions: new DiscountRedemptions(deps),
  };
}

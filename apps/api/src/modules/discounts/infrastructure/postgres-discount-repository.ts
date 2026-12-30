// `tenant.discounts`, `tenant.discount_targets` and `tenant.discount_redemptions` (data model §7), in
// the open unit of work of a store, with the tables of what is got and of whom a discount is for.
// `used_count` moves only with the redemptions it counts.
import type { Uuid } from '@sb/core';
import {
  discountCustomers,
  discountGetTargets,
  discountRedemptions,
  discounts,
  discountSegments,
  discountTargets,
} from '@sb/db';
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  not,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { containing } from '../../../runtime/database/like.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  DiscountListQuery,
  DiscountRepository,
  Redeemer,
  Redemption,
} from '../application/ports.ts';
import type { Discount, DiscountTarget, DiscountValue, Eligibility } from '../domain/discount.ts';

type DiscountRow = typeof discounts.$inferSelect;

/** `isAutomatic`, as the table says it. */
const isAutomaticRow = sql`(${discounts.code} IS NULL AND NOT ${discounts.uniqueCodes})`;

/** What a discount's other tables hold, in the order the merchant chose. */
interface Named {
  readonly targets: readonly Uuid[];
  readonly gets: readonly Uuid[];
  readonly who: readonly Uuid[];
}

const scopeOf = (type: DiscountTarget['type'], ids: readonly Uuid[]): DiscountTarget =>
  type === 'order' ? { type } : { type, ids };

/** Verified boundary: the checks of the table keep each kind's own value. */
function valueOf(row: DiscountRow, gets: readonly Uuid[]): DiscountValue {
  const { kind, percentageBps, amount } = row;
  switch (kind) {
    case 'buy_x_get_y':
      return {
        kind,
        buyQuantity: row.buyQuantity ?? 1,
        getQuantity: row.getQuantity ?? 1,
        get: scopeOf(row.getAppliesTo ?? 'order', gets),
        percentageBps: percentageBps ?? 0,
        maxUsesPerOrder: row.maxUsesPerOrder,
      };
    case 'percentage':
      return { kind, percentageBps: percentageBps ?? 0 };
    case 'fixed_amount':
      return { kind, amount: amount ?? 0 };
    case 'free_shipping':
      return { kind };
  }
}

function discountOf(row: DiscountRow, { targets, gets, who }: Named): Discount {
  const eligibility: Eligibility =
    row.eligibility === 'everyone'
      ? { type: row.eligibility }
      : { type: row.eligibility, ids: who };
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    code: row.code ?? '',
    uniqueCodes: row.uniqueCodes,
    title: row.title,
    value: valueOf(row, gets),
    target: scopeOf(row.appliesTo, targets),
    minSubtotalAmount: row.minSubtotalAmount,
    minQuantity: row.minQuantity,
    usageLimit: row.usageLimit,
    usageLimitPerCustomer: row.usageLimitPerCustomer,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    enabled: row.status === 'active',
    priority: row.priority,
    combinesWith: row.combinesWith,
    eligibility,
    usedCount: row.usedCount,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** What a merchant's change may write: everything but the count of uses. */
function writableOf(discount: Discount) {
  const { value, target } = discount;
  const offer = value.kind === 'buy_x_get_y' ? value : null;
  return {
    code: discount.code === '' ? null : discount.code,
    uniqueCodes: discount.uniqueCodes,
    title: discount.title,
    kind: value.kind,
    percentageBps:
      value.kind === 'percentage' ? value.percentageBps : (offer?.percentageBps ?? null),
    amount: value.kind === 'fixed_amount' ? value.amount : null,
    appliesTo: target.type,
    buyQuantity: offer?.buyQuantity ?? null,
    getQuantity: offer?.getQuantity ?? null,
    getAppliesTo: offer?.get.type ?? null,
    maxUsesPerOrder: offer?.maxUsesPerOrder ?? null,
    priority: discount.priority,
    combinesWith: [...discount.combinesWith],
    eligibility: discount.eligibility.type,
    minSubtotalAmount: discount.minSubtotalAmount,
    minQuantity: discount.minQuantity,
    usageLimit: discount.usageLimit,
    usageLimitPerCustomer: discount.usageLimitPerCustomer,
    startsAt: discount.startsAt,
    endsAt: discount.endsAt,
    status: discount.enabled ? ('active' as const) : ('disabled' as const),
    version: discount.version,
    updatedAt: discount.updatedAt,
  };
}

/** What each discount names, in the order of the rows. */
function grouped(
  rows: readonly { readonly discountId: string; readonly named: string }[],
): ReadonlyMap<string, Uuid[]> {
  const found = new Map<string, Uuid[]>();
  for (const { discountId, named } of rows) {
    // Verified boundary: identifiers are the UUIDs the database holds.
    found.set(discountId, [...(found.get(discountId) ?? []), named as Uuid]);
  }
  return found;
}

/** `stateOf` of the domain, as a condition. */
function inState({ state, now }: DiscountListQuery): SQL | undefined {
  if (state === null) return undefined;
  if (state === 'disabled') return eq(discounts.status, 'disabled');
  const enabled = eq(discounts.status, 'active');
  if (state === 'scheduled') return and(enabled, gt(discounts.startsAt, now));
  const started = lte(discounts.startsAt, now);
  return state === 'expired'
    ? and(enabled, started, lte(discounts.endsAt, now))
    : and(enabled, started, or(isNull(discounts.endsAt), gt(discounts.endsAt, now)));
}

class PostgresDiscountRepository extends TenantRepository implements DiscountRepository {
  async #withNamed(rows: readonly DiscountRow[]): Promise<readonly Discount[]> {
    const idsWhere = (test: (row: DiscountRow) => boolean) => rows.filter(test).map(({ id }) => id);
    const [targets, gets, segments, people] = await Promise.all([
      this.#targetsIn(
        discountTargets,
        idsWhere(({ appliesTo }) => appliesTo !== 'order'),
      ),
      this.#targetsIn(
        discountGetTargets,
        idsWhere(({ getAppliesTo }) => getAppliesTo !== null && getAppliesTo !== 'order'),
      ),
      this.#segmentsOf(idsWhere(({ eligibility }) => eligibility === 'segments')),
      this.#customersOf(idsWhere(({ eligibility }) => eligibility === 'customers')),
    ]);
    return rows.map((row) =>
      discountOf(row, {
        targets: targets.get(row.id) ?? [],
        gets: gets.get(row.id) ?? [],
        who: (row.eligibility === 'segments' ? segments : people).get(row.id) ?? [],
      }),
    );
  }

  async #targetsIn(
    table: typeof discountTargets | typeof discountGetTargets,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, Uuid[]>> {
    if (ids.length === 0) return new Map();
    return grouped(
      await this.tx
        .select({ discountId: table.discountId, named: table.targetId })
        .from(table)
        .where(and(this.ofStore(table.storeId), inArray(table.discountId, [...ids])))
        // In the order the merchant chose them: identifiers are written in it.
        .orderBy(asc(table.id)),
    );
  }

  async #segmentsOf(ids: readonly string[]): Promise<ReadonlyMap<string, Uuid[]>> {
    if (ids.length === 0) return new Map();
    const table = discountSegments;
    return grouped(
      await this.tx
        .select({ discountId: table.discountId, named: table.segmentId })
        .from(table)
        .where(and(this.ofStore(table.storeId), inArray(table.discountId, [...ids])))
        .orderBy(asc(table.id)),
    );
  }

  async #customersOf(ids: readonly string[]): Promise<ReadonlyMap<string, Uuid[]>> {
    if (ids.length === 0) return new Map();
    const table = discountCustomers;
    return grouped(
      await this.tx
        .select({ discountId: table.discountId, named: table.customerId })
        .from(table)
        .where(and(this.ofStore(table.storeId), inArray(table.discountId, [...ids])))
        .orderBy(asc(table.id)),
    );
  }

  async #one(rows: readonly DiscountRow[]): Promise<Discount | null> {
    const [discount] = await this.#withNamed(rows);
    return discount ?? null;
  }

  async list(query: DiscountListQuery): Promise<readonly Discount[]> {
    const { field, direction } = query.sort;
    const sort = [discounts[field], discounts.id];
    const pattern = query.search === null ? null : containing(query.search);
    const rows = await this.tx
      .select()
      .from(discounts)
      .where(
        and(
          this.ofStore(discounts.storeId),
          query.automatic === null
            ? undefined
            : query.automatic
              ? isAutomaticRow
              : not(isAutomaticRow),
          keysetAfter(
            sort,
            direction,
            query.after === null ? null : [query.after.value, query.after.id],
          ),
          pattern === null
            ? undefined
            : or(
                sql`${discounts.code}::text ilike ${pattern}`,
                sql`${discounts.title} ilike ${pattern}`,
              ),
          inState(query),
        ),
      )
      .orderBy(...keysetOrder(sort, direction))
      .limit(query.limit);
    return this.#withNamed(rows);
  }

  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<Discount | null> {
    const query = this.tx
      .select()
      .from(discounts)
      .where(and(this.ofStore(discounts.storeId), eq(discounts.id, id)));
    return this.#one(lock ? await query.for('update') : await query);
  }

  async findByCode(code: string): Promise<Discount | null> {
    return this.#one(
      await this.tx
        .select()
        .from(discounts)
        .where(and(this.ofStore(discounts.storeId), eq(discounts.code, code))),
    );
  }

  async automatic(now: Date): Promise<readonly Discount[]> {
    return this.#withNamed(
      await this.tx
        .select()
        .from(discounts)
        .where(
          and(
            this.ofStore(discounts.storeId),
            isAutomaticRow,
            eq(discounts.status, 'active'),
            lte(discounts.startsAt, now),
            or(isNull(discounts.endsAt), gt(discounts.endsAt, now)),
          ),
        )
        .orderBy(asc(discounts.priority), asc(discounts.id)),
    );
  }

  async countAutomatic(except: Uuid | null): Promise<number> {
    const [row] = await this.tx
      .select({ automatic: count() })
      .from(discounts)
      .where(
        and(
          this.ofStore(discounts.storeId),
          isAutomaticRow,
          eq(discounts.status, 'active'),
          except === null ? undefined : ne(discounts.id, except),
        ),
      );
    return row?.automatic ?? 0;
  }

  /** What the discount names in its other tables. */
  async #insertNamed({ id, target, value, eligibility }: Discount): Promise<void> {
    const own = { storeId: this.storeId, discountId: id };
    const targetsOf = (scope: DiscountTarget) =>
      scope.type === 'order'
        ? []
        : scope.ids.map((targetId) => ({
            ...own,
            targetType: scope.type === 'products' ? ('product' as const) : ('collection' as const),
            targetId,
          }));
    const [bought, got] = [
      targetsOf(target),
      targetsOf(value.kind === 'buy_x_get_y' ? value.get : { type: 'order' }),
    ];
    if (bought.length > 0) await this.tx.insert(discountTargets).values(bought);
    if (got.length > 0) await this.tx.insert(discountGetTargets).values(got);
    if (eligibility.type === 'segments') {
      await this.tx
        .insert(discountSegments)
        .values(eligibility.ids.map((segmentId) => ({ ...own, segmentId })));
    }
    if (eligibility.type === 'customers') {
      await this.tx
        .insert(discountCustomers)
        .values(eligibility.ids.map((customerId) => ({ ...own, customerId })));
    }
  }

  async #deleteNamed(discountId: Uuid): Promise<void> {
    for (const table of [
      discountTargets,
      discountGetTargets,
      discountSegments,
      discountCustomers,
    ]) {
      await this.tx
        .delete(table)
        .where(and(this.ofStore(table.storeId), eq(table.discountId, discountId)));
    }
  }

  async insert(discount: Discount): Promise<boolean> {
    const inserted = await this.tx
      .insert(discounts)
      .values({
        ...writableOf(discount),
        id: discount.id,
        storeId: this.storeId,
        usedCount: 0,
        createdAt: discount.createdAt,
      })
      .onConflictDoNothing({ target: [discounts.storeId, discounts.code] })
      .returning({ id: discounts.id });
    if (inserted.length === 0) return false;
    await this.#insertNamed(discount);
    return true;
  }

  async update(discount: Discount): Promise<boolean> {
    try {
      // A savepoint: a code that is taken fails only this statement.
      await this.tx.transaction(async (savepoint) => {
        await savepoint
          .update(discounts)
          .set(writableOf(discount))
          .where(and(this.ofStore(discounts.storeId), eq(discounts.id, discount.id)));
      });
    } catch (error) {
      if (violates(error, 'discounts_store_id_code_key')) return false;
      throw error;
    }
    await this.#deleteNamed(discount.id);
    await this.#insertNamed(discount);
    return true;
  }

  async delete(id: Uuid): Promise<void> {
    await this.tx
      .delete(discounts)
      .where(and(this.ofStore(discounts.storeId), eq(discounts.id, id)));
  }

  async usesOf(
    discountId: Uuid,
    { cartId, customerId, email }: Redeemer,
  ): Promise<{ readonly own: boolean; readonly byCustomer: number }> {
    const ofDiscount = and(
      this.ofStore(discountRedemptions.storeId),
      eq(discountRedemptions.discountId, discountId),
    );
    const own = await this.tx
      .select({ id: discountRedemptions.id })
      .from(discountRedemptions)
      .where(and(ofDiscount, eq(discountRedemptions.cartId, cartId)));
    if (customerId === null && email === null) return { own: own.length > 0, byCustomer: 0 };
    const [others] = await this.tx
      .select({ uses: count() })
      .from(discountRedemptions)
      .where(
        and(
          ofDiscount,
          ne(discountRedemptions.cartId, cartId),
          or(
            customerId === null ? undefined : eq(discountRedemptions.customerId, customerId),
            email === null ? undefined : eq(discountRedemptions.email, email),
          ),
        ),
      );
    return { own: own.length > 0, byCustomer: others?.uses ?? 0 };
  }

  async take(discountId: Uuid): Promise<boolean> {
    const taken = await this.tx
      .update(discounts)
      .set({ usedCount: sql`${discounts.usedCount} + 1` })
      .where(
        and(
          this.ofStore(discounts.storeId),
          eq(discounts.id, discountId),
          or(isNull(discounts.usageLimit), lt(discounts.usedCount, discounts.usageLimit)),
        ),
      )
      .returning({ id: discounts.id });
    return taken.length === 1;
  }

  async insertRedemption(redemption: Redemption, now: Date): Promise<void> {
    await this.tx.insert(discountRedemptions).values({
      id: redemption.id,
      storeId: this.storeId,
      discountId: redemption.discountId,
      codeId: redemption.codeId,
      cartId: redemption.cartId,
      customerId: redemption.customerId,
      email: redemption.email,
      amount: redemption.amount,
      createdAt: now,
    });
  }

  async updateRedemption({
    codeId,
    discountId,
    cartId,
    customerId,
    email,
    amount,
  }: Omit<Redemption, 'id'>): Promise<void> {
    await this.tx
      .update(discountRedemptions)
      .set({ codeId, customerId, email, amount })
      .where(
        and(
          this.ofStore(discountRedemptions.storeId),
          eq(discountRedemptions.discountId, discountId),
          eq(discountRedemptions.cartId, cartId),
        ),
      );
  }

  async assignOrder(cartId: Uuid, orderId: Uuid, customerId: Uuid | null): Promise<void> {
    await this.tx
      .update(discountRedemptions)
      .set({ orderId, customerId })
      .where(
        and(
          this.ofStore(discountRedemptions.storeId),
          eq(discountRedemptions.cartId, cartId),
          isNull(discountRedemptions.orderId),
        ),
      );
  }

  async release(cartId: Uuid): Promise<void> {
    const released = await this.tx
      .delete(discountRedemptions)
      .where(
        and(
          this.ofStore(discountRedemptions.storeId),
          eq(discountRedemptions.cartId, cartId),
          isNull(discountRedemptions.orderId),
        ),
      )
      .returning({ discountId: discountRedemptions.discountId });
    // One each: a cart uses a discount once.
    for (const { discountId } of released) {
      await this.tx
        .update(discounts)
        .set({ usedCount: sql`${discounts.usedCount} - 1` })
        .where(and(this.ofStore(discounts.storeId), eq(discounts.id, discountId)));
    }
  }
}

/** Whether `error` (or what it wraps) is a violation of the unique constraint `name`. */
function violates(error: unknown, name: string): boolean {
  if (!(error instanceof Error)) return false;
  if ('code' in error && error.code === '23505' && 'constraint' in error) {
    return error.constraint === name;
  }
  return violates(error.cause, name);
}

export function discountRepositoryOf(units: Pick<UnitOfWork, 'scope'>): () => DiscountRepository {
  return () => new PostgresDiscountRepository(units.scope);
}

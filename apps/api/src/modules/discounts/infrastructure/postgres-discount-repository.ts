// `tenant.discounts`, `tenant.discount_targets` and `tenant.discount_redemptions` (data model §7), in
// the open unit of work of a store. A discount without a code (automatic, P6) is never found here.
// `used_count` moves only with the redemptions it counts.
import type { Uuid } from '@sb/core';
import { discountRedemptions, discounts, discountTargets } from '@sb/db';
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import { keysetAfter, keysetOrder } from '../../../runtime/database/keyset.ts';
import { TenantRepository } from '../../../runtime/database/tenant-repository.ts';
import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type {
  DiscountListQuery,
  DiscountRepository,
  Redeemer,
  Redemption,
} from '../application/ports.ts';
import type { Discount, DiscountTarget, DiscountValue } from '../domain/discount.ts';

type DiscountRow = typeof discounts.$inferSelect;

/** Verified boundary: `discounts_value_check` keeps each kind's own value. */
function valueOf({ kind, percentageBps, amount }: DiscountRow): DiscountValue {
  switch (kind) {
    case 'percentage':
      return { kind, percentageBps: percentageBps ?? 0 };
    case 'fixed_amount':
      return { kind, amount: amount ?? 0 };
    case 'free_shipping':
      return { kind };
  }
}

function discountOf(row: DiscountRow, targetIds: readonly Uuid[]): Discount {
  const target: DiscountTarget =
    row.appliesTo === 'order' ? { type: 'order' } : { type: row.appliesTo, ids: targetIds };
  return {
    // Verified boundary: identifiers are the UUIDs the database holds.
    id: row.id as Uuid,
    code: row.code ?? '',
    title: row.title,
    value: valueOf(row),
    target,
    minSubtotalAmount: row.minSubtotalAmount,
    minQuantity: row.minQuantity,
    usageLimit: row.usageLimit,
    usageLimitPerCustomer: row.usageLimitPerCustomer,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    enabled: row.status === 'active',
    usedCount: row.usedCount,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** What a merchant's change may write: everything but the count of uses. */
function writableOf(discount: Discount) {
  const { value, target } = discount;
  return {
    code: discount.code,
    title: discount.title,
    kind: value.kind,
    percentageBps: value.kind === 'percentage' ? value.percentageBps : null,
    amount: value.kind === 'fixed_amount' ? value.amount : null,
    appliesTo: target.type,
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

/** A `LIKE` pattern that finds `text` anywhere: `%`, `_` and `\` in it match themselves. */
function containing(text: string): string {
  return `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;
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
  async #withTargets(rows: readonly DiscountRow[]): Promise<readonly Discount[]> {
    const targeted = rows.filter(({ appliesTo }) => appliesTo !== 'order').map(({ id }) => id);
    const targets = new Map<string, Uuid[]>();
    if (targeted.length > 0) {
      const found = await this.tx
        .select()
        .from(discountTargets)
        .where(
          and(this.ofStore(discountTargets.storeId), inArray(discountTargets.discountId, targeted)),
        )
        // In the order the merchant chose them: identifiers are written in it.
        .orderBy(asc(discountTargets.id));
      for (const { discountId, targetId } of found) {
        targets.set(discountId, [...(targets.get(discountId) ?? []), targetId as Uuid]);
      }
    }
    return rows.map((row) => discountOf(row, targets.get(row.id) ?? []));
  }

  async #one(rows: readonly DiscountRow[]): Promise<Discount | null> {
    const [discount] = await this.#withTargets(rows);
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
          isNotNull(discounts.code),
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
    return this.#withTargets(rows);
  }

  async find(id: Uuid, { lock }: { readonly lock: boolean }): Promise<Discount | null> {
    const query = this.tx
      .select()
      .from(discounts)
      .where(and(this.ofStore(discounts.storeId), eq(discounts.id, id), isNotNull(discounts.code)));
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

  async #insertTargets({ id, target }: Discount): Promise<void> {
    if (target.type === 'order') return;
    const targetType = target.type === 'products' ? ('product' as const) : ('collection' as const);
    await this.tx.insert(discountTargets).values(
      target.ids.map((targetId) => ({
        storeId: this.storeId,
        discountId: id,
        targetType,
        targetId,
      })),
    );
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
    await this.#insertTargets(discount);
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
    await this.tx
      .delete(discountTargets)
      .where(
        and(this.ofStore(discountTargets.storeId), eq(discountTargets.discountId, discount.id)),
      );
    await this.#insertTargets(discount);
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
      cartId: redemption.cartId,
      customerId: redemption.customerId,
      email: redemption.email,
      amount: redemption.amount,
      createdAt: now,
    });
  }

  async updateRedemption({
    discountId,
    cartId,
    customerId,
    email,
    amount,
  }: Omit<Redemption, 'id'>): Promise<void> {
    await this.tx
      .update(discountRedemptions)
      .set({ customerId, email, amount })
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

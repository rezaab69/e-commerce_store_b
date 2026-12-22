// The merchant's discounts (DSC-001, DSC-002; API design §10.2), in the store's unit of work, which
// the tenant interceptor opened after checking `discounts:read` or `discounts:write`.
import {
  type AppError,
  appError,
  err,
  type FieldIssue,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  type Discount,
  type DiscountFields,
  discountIssues,
  type DiscountState,
  type DiscountTarget,
  stateOf,
} from '../domain/discount.ts';
import type { DiscountDependencies, DiscountListQuery } from './ports.ts';

const DISCOUNT_NOT_FOUND = notFoundError('Discount');
const CODE_TAKEN = appError('conflict', 'This store already has a discount with this code.', {
  issues: [{ path: 'code', code: 'taken', message: 'Another discount of this store has it.' }],
});
const USED = appError(
  'conflict',
  'This discount has been used and stays for its orders. Turn it off instead.',
);

/** A discount with its state now and the titles of what it targets. */
export interface DiscountView {
  readonly discount: Discount;
  readonly state: DiscountState;
  /** By identifier; those that no longer exist are absent. */
  readonly titles: ReadonlyMap<Uuid, string>;
}

/** `conflict`: the discount changed since the version the caller read. */
export type DiscountChange<T> = { readonly kind: 'conflict'; readonly current: DiscountView } | T;

/** `startsAt` left out is now. */
export type NewDiscount = Omit<DiscountFields, 'startsAt'> & { readonly startsAt?: Date };

export class DiscountUseCases {
  readonly #deps: DiscountDependencies;

  constructor(deps: DiscountDependencies) {
    this.#deps = deps;
  }

  async #views(discounts: readonly Discount[]): Promise<readonly DiscountView[]> {
    const { catalog, clock } = this.#deps;
    const idsOf = (type: DiscountTarget['type']) => [
      ...new Set(
        discounts.flatMap(({ target }) =>
          target.type === type && target.type !== 'order' ? target.ids : [],
        ),
      ),
    ];
    const [products, collections] = await Promise.all([
      catalog.productTitles(idsOf('products')),
      catalog.collectionTitles(idsOf('collections')),
    ]);
    const now = clock.now();
    return discounts.map((discount) => ({
      discount,
      state: stateOf(discount, now),
      titles: discount.target.type === 'products' ? products : collections,
    }));
  }

  async #view(discount: Discount): Promise<DiscountView> {
    const [view] = await this.#views([discount]);
    if (view === undefined) throw new Error('A discount has a view');
    return view;
  }

  /** The targets the catalog does not have, among those the discount did not name before. */
  async #unknownTargets(
    target: DiscountTarget,
    before: DiscountTarget | null,
  ): Promise<readonly FieldIssue[]> {
    if (target.type === 'order') return [];
    const { catalog } = this.#deps;
    const kept = new Set(before?.type === target.type ? before.ids : []);
    const known =
      target.type === 'products'
        ? await catalog.productTitles(target.ids)
        : await catalog.collectionTitles(target.ids);
    return target.ids.flatMap((id, index) =>
      known.has(id) || kept.has(id)
        ? []
        : [
            {
              path: `target.ids[${String(index)}]`,
              code: 'not_found',
              message: 'This store has no such product or collection.',
            },
          ],
    );
  }

  async #check(
    fields: DiscountFields,
    before: DiscountTarget | null,
  ): Promise<Result<null, AppError>> {
    const issues = [
      ...discountIssues(fields),
      ...(await this.#unknownTargets(fields.target, before)),
    ];
    return issues.length === 0 ? ok(null) : err(validationError(issues));
  }

  async list(query: Omit<DiscountListQuery, 'now'>): Promise<readonly DiscountView[]> {
    const now = this.#deps.clock.now();
    return this.#views(await this.#deps.discounts().list({ ...query, now }));
  }

  async get(id: Uuid): Promise<Result<DiscountView, AppError>> {
    const discount = await this.#deps.discounts().find(id, { lock: false });
    return discount === null ? err(DISCOUNT_NOT_FOUND) : ok(await this.#view(discount));
  }

  async create(input: NewDiscount): Promise<Result<DiscountView, AppError>> {
    const now = this.#deps.clock.now();
    const fields = { ...input, startsAt: input.startsAt ?? now };
    const checked = await this.#check(fields, null);
    if (!checked.ok) return checked;
    const discount: Discount = {
      ...fields,
      id: this.#deps.ids.next(),
      usedCount: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    if (!(await this.#deps.discounts().insert(discount))) return err(CODE_TAKEN);
    return ok(await this.#view(discount));
  }

  async update(
    id: Uuid,
    expectedVersion: number,
    changes: Partial<DiscountFields>,
  ): Promise<
    Result<DiscountChange<{ readonly kind: 'updated'; readonly view: DiscountView }>, AppError>
  > {
    const repository = this.#deps.discounts();
    const current = await repository.find(id, { lock: true });
    if (current === null) return err(DISCOUNT_NOT_FOUND);
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.#view(current) });
    }
    const next: Discount = {
      ...current,
      ...changes,
      version: current.version + 1,
      updatedAt: this.#deps.clock.now(),
    };
    const checked = await this.#check(next, current.target);
    if (!checked.ok) return checked;
    if (!(await repository.update(next))) return err(CODE_TAKEN);
    return ok({ kind: 'updated', view: await this.#view(next) });
  }

  /** Of a discount nobody has used: one that was is kept for its orders and its limits. */
  async delete(
    id: Uuid,
    expectedVersion: number,
  ): Promise<Result<DiscountChange<{ readonly kind: 'deleted' }>, AppError>> {
    const repository = this.#deps.discounts();
    const current = await repository.find(id, { lock: true });
    if (current === null) return err(DISCOUNT_NOT_FOUND);
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.#view(current) });
    }
    if (current.usedCount > 0) return err(USED);
    await repository.delete(id);
    return ok({ kind: 'deleted' });
  }
}

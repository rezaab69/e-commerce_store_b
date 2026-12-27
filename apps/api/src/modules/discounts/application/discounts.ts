// The merchant's discounts (DSC-001 to DSC-005; API design §10.2), in the store's unit of work, which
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
  isAutomatic,
  type Offer,
  partsOf,
  type SimpleValue,
  stateOf,
  valueOfParts,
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

/** The most automatic discounts turned on (`AUTOMATIC_DISCOUNTS_MAX`): every cart is tried with each. */
const AUTOMATIC_MAX = 25;
const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(AUTOMATIC_MAX)} automatic discounts turned on. Turn one off first.`,
  {
    issues: [
      { path: 'enabled', code: 'too_many', message: 'Too many automatic discounts are turned on.' },
    ],
  },
);

/** A discount with its state now and the titles of what it targets. */
export interface DiscountView {
  readonly discount: Discount;
  readonly state: DiscountState;
  /** Of products, collections, segments and customers; those that no longer exist are absent. */
  readonly titles: ReadonlyMap<Uuid, string>;
}

/** `conflict`: the discount changed since the version the caller read. */
export type DiscountChange<T> = { readonly kind: 'conflict'; readonly current: DiscountView } | T;

/** `startsAt` left out is now. */
export type NewDiscount = Omit<DiscountFields, 'startsAt' | 'value'> & {
  readonly startsAt?: Date;
  readonly value: SimpleValue;
  readonly offer: Offer | null;
};

/** What a change leaves out stays as it is, the offer too. */
export type DiscountChanges = Partial<Omit<DiscountFields, 'value'>> & {
  readonly value?: SimpleValue;
  readonly offer?: Offer | null;
};

const OFFER_NEEDS_PERCENTAGE = validationError([
  {
    path: 'buyXGetY',
    code: 'not_supported',
    message: '"Buy X, get Y" takes a percentage off the units got.',
  },
]);

/** Turned on, and of the kind some plans do not include. */
function isAdvanced(fields: DiscountFields): boolean {
  return fields.enabled && (isAutomatic(fields) || fields.value.kind === 'buy_x_get_y');
}

export class DiscountUseCases {
  readonly #deps: DiscountDependencies;

  constructor(deps: DiscountDependencies) {
    this.#deps = deps;
  }

  async #views(discounts: readonly Discount[]): Promise<readonly DiscountView[]> {
    const { catalog, clock } = this.#deps;
    const { audience } = this.#deps;
    const scopes = discounts.flatMap(({ target, value, eligibility }) => [
      target,
      eligibility,
      ...(value.kind === 'buy_x_get_y' ? [value.get] : []),
    ]);
    const idsOf = (type: (typeof scopes)[number]['type']) => [
      ...new Set(
        scopes.flatMap((scope) => (scope.type === type && 'ids' in scope ? scope.ids : [])),
      ),
    ];
    const titles = new Map(
      (
        await Promise.all([
          catalog.productTitles(idsOf('products')),
          catalog.collectionTitles(idsOf('collections')),
          audience.segmentNames(idsOf('segments')),
          audience.customerNames(idsOf('customers')),
        ])
      ).flatMap((named) => [...named]),
    );
    const now = clock.now();
    return discounts.map((discount) => ({
      discount,
      state: stateOf(discount, now),
      titles,
    }));
  }

  async #view(discount: Discount): Promise<DiscountView> {
    const [view] = await this.#views([discount]);
    if (view === undefined) throw new Error('A discount has a view');
    return view;
  }

  /** Those for whom it is that the store does not have. */
  async #unknownAudience({ eligibility }: DiscountFields): Promise<readonly FieldIssue[]> {
    if (eligibility.type === 'everyone') return [];
    const { audience } = this.#deps;
    const known =
      eligibility.type === 'segments'
        ? await audience.segmentNames(eligibility.ids)
        : await audience.customerNames(eligibility.ids);
    return eligibility.ids.flatMap((id, index) =>
      known.has(id)
        ? []
        : [
            {
              path: `eligibility.ids[${String(index)}]`,
              code: 'not_found',
              message: 'This store has no such segment or customer.',
            },
          ],
    );
  }

  /** The targets the catalog does not have, among those the discount did not name before. */
  async #unknownTargets(
    target: DiscountTarget,
    before: DiscountTarget | null,
    path: string,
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
              path: `${path}.ids[${String(index)}]`,
              code: 'not_found',
              message: 'This store has no such product or collection.',
            },
          ],
    );
  }

  async #check(fields: DiscountFields, before: Discount | null): Promise<Result<null, AppError>> {
    const getOf = (discount: DiscountFields | null) =>
      discount?.value.kind === 'buy_x_get_y' ? discount.value.get : null;
    const issues = [
      ...discountIssues(fields),
      ...(await this.#unknownTargets(fields.target, before?.target ?? null, 'target')),
      ...(await this.#unknownTargets(
        getOf(fields) ?? { type: 'order' },
        getOf(before),
        'value.get',
      )),
      ...(await this.#unknownAudience(fields)),
    ];
    if (issues.length > 0) return err(validationError(issues));
    // One the plan no longer includes stays as it is, and can be changed and turned off: only
    // another cannot be turned on (BIL-006).
    if (isAdvanced(fields) && !(before !== null && isAdvanced(before))) {
      const included = await this.#deps.advanced();
      if (!included.ok) return included;
    }
    const isTried = isAutomatic(fields) && fields.enabled;
    return isTried &&
      (await this.#deps.discounts().countAutomatic(before?.id ?? null)) >= AUTOMATIC_MAX
      ? err(TOO_MANY)
      : ok(null);
  }

  async list(query: Omit<DiscountListQuery, 'now'>): Promise<readonly DiscountView[]> {
    const now = this.#deps.clock.now();
    return this.#views(await this.#deps.discounts().list({ ...query, now }));
  }

  async get(id: Uuid): Promise<Result<DiscountView, AppError>> {
    const discount = await this.#deps.discounts().find(id, { lock: false });
    return discount === null ? err(DISCOUNT_NOT_FOUND) : ok(await this.#view(discount));
  }

  async create({ offer, ...input }: NewDiscount): Promise<Result<DiscountView, AppError>> {
    const now = this.#deps.clock.now();
    const value = valueOfParts(input.value, offer);
    if (value === null) return err(OFFER_NEEDS_PERCENTAGE);
    const fields = { ...input, value, startsAt: input.startsAt ?? now };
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
    { value: simple, offer, ...changes }: DiscountChanges,
  ): Promise<
    Result<DiscountChange<{ readonly kind: 'updated'; readonly view: DiscountView }>, AppError>
  > {
    const repository = this.#deps.discounts();
    const current = await repository.find(id, { lock: true });
    if (current === null) return err(DISCOUNT_NOT_FOUND);
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: await this.#view(current) });
    }
    const parts = partsOf(current.value);
    const value = valueOfParts(simple ?? parts.simple, offer === undefined ? parts.offer : offer);
    if (value === null) return err(OFFER_NEEDS_PERCENTAGE);
    const next: Discount = {
      ...current,
      ...changes,
      value,
      version: current.version + 1,
      updatedAt: this.#deps.clock.now(),
    };
    const checked = await this.#check(next, current);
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

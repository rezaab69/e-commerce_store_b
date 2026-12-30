// Batches of codes that each give a discount once (DSC-007; P8.7.3), for a letter to every customer or
// a leaflet with a code of its own. The codes are random, so that one says nothing of the next.
import {
  DISCOUNT_CODE_RANDOM_LENGTH,
  DISCOUNT_CODES_MAX,
  DISCOUNT_CODES_PER_BATCH_MAX,
} from '@sb/contracts';
import {
  type AppError,
  appError,
  err,
  invariant,
  notFoundError,
  ok,
  type Result,
  type Uuid,
} from '@sb/core';

import type { CodeBatch, CountedBatch, DiscountDependencies, UniqueCode } from './ports.ts';

/** Without 0 and O, 1, I and L, which people take for one another. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const NOT_UNIQUE = appError('conflict', 'This discount has a code of its own, or none.', {
  meta: { reason: 'not_unique_codes' },
});
const TOO_MANY = appError(
  'conflict',
  `A discount has at most ${String(DISCOUNT_CODES_MAX)} unique codes.`,
  { meta: { reason: 'too_many_codes' } },
);

export class UniqueCodeUseCases {
  readonly #deps: DiscountDependencies;

  constructor(deps: DiscountDependencies) {
    this.#deps = deps;
  }

  async generate(
    discountId: Uuid,
    { prefix, quantity }: { readonly prefix: string; readonly quantity: number },
  ): Promise<Result<CountedBatch, AppError>> {
    invariant(quantity <= DISCOUNT_CODES_PER_BATCH_MAX, 'The contract limits a batch');
    const { clock, ids } = this.#deps;
    const discount = await this.#deps.discounts().find(discountId, { lock: true });
    if (discount === null) return err(notFoundError('Discount'));
    if (!discount.uniqueCodes) return err(NOT_UNIQUE);
    const codes = this.#deps.codes();
    if ((await codes.countOf(discountId)) + quantity > DISCOUNT_CODES_MAX) return err(TOO_MANY);
    const batch: CodeBatch = { id: ids.next(), discountId, prefix, createdAt: clock.now() };
    await codes.insertBatch(batch);
    let left = quantity;
    // A code the store has already is made again; among 31^10 that hardly ever happens.
    while (left > 0) left -= await codes.add(batch, this.#fresh(prefix, left));
    return ok({ ...batch, codes: quantity, used: 0 });
  }

  #fresh(prefix: string, quantity: number): { readonly id: Uuid; readonly code: string }[] {
    const start = prefix === '' ? '' : `${prefix}-`;
    const made = new Set<string>();
    while (made.size < quantity) {
      made.add(`${start}${this.#deps.random(DISCOUNT_CODE_RANDOM_LENGTH, ALPHABET)}`);
    }
    return [...made].map((code) => ({ id: this.#deps.ids.next(), code }));
  }

  async batches(discountId: Uuid): Promise<Result<readonly CountedBatch[], AppError>> {
    const discount = await this.#deps.discounts().find(discountId, { lock: false });
    if (discount === null) return err(notFoundError('Discount'));
    return ok(await this.#deps.codes().batches(discountId));
  }

  async codesOf(discountId: Uuid, batchId: Uuid): Promise<Result<readonly UniqueCode[], AppError>> {
    const batch = await this.#deps.codes().batch(discountId, batchId);
    return batch === null
      ? err(notFoundError('Batch'))
      : ok(await this.#deps.codes().codesOf(batchId));
  }

  /** Under the discount's lock, as claims are: a code being claimed now is either used or gone. */
  async withdraw(discountId: Uuid, batchId: Uuid): Promise<Result<void, AppError>> {
    await this.#deps.discounts().find(discountId, { lock: true });
    const batch = await this.#deps.codes().batch(discountId, batchId);
    if (batch === null) return err(notFoundError('Batch'));
    await this.#deps.codes().withdraw(batchId);
    return ok(undefined);
  }
}

// The merchant's tax rates (TAX-002; API design §10.2), in the store's unit of work, which the
// tenant interceptor opened after checking `settings:read` or `settings:write`.
import {
  type AppError,
  appError,
  err,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  TAX_RATES_LIMIT,
  type TaxRateFields,
  taxRateIssues,
  type TaxRateRecord,
} from '../domain/tax-rates.ts';
import type { TaxRateDependencies, TaxRatePosition } from './ports.ts';

const NOT_FOUND = notFoundError('Tax rate');

const NAME_TAKEN = appError('conflict', 'This country and region have a rate of this name.', {
  issues: [
    {
      path: 'name',
      code: 'taken',
      message: 'This country and region have a rate of this name.',
    },
  ],
});

const TOO_MANY = appError(
  'conflict',
  `A store has at most ${String(TAX_RATES_LIMIT)} tax rates. Delete one first.`,
);

export class TaxRateUseCases {
  readonly #deps: TaxRateDependencies;

  constructor(deps: TaxRateDependencies) {
    this.#deps = deps;
  }

  list(limit: number, after: TaxRatePosition | null): Promise<readonly TaxRateRecord[]> {
    return this.#deps.rates().list({ limit, after });
  }

  async create(fields: TaxRateFields): Promise<Result<TaxRateRecord, AppError>> {
    const issues = taxRateIssues(fields);
    if (issues.length > 0) return err(validationError(issues));
    const repository = this.#deps.rates();
    await repository.lock();
    if ((await repository.count()) >= TAX_RATES_LIMIT) return err(TOO_MANY);
    const rate = { ...fields, id: this.#deps.ids.next() };
    return (await repository.insert(rate, this.#deps.clock.now())) ? ok(rate) : err(NAME_TAKEN);
  }

  async update(
    id: Uuid,
    changes: Partial<TaxRateFields>,
  ): Promise<Result<TaxRateRecord, AppError>> {
    const repository = this.#deps.rates();
    await repository.lock();
    const current = await repository.find(id);
    if (current === null) return err(NOT_FOUND);
    const rate = { ...current, ...changes };
    const issues = taxRateIssues(rate);
    if (issues.length > 0) return err(validationError(issues));
    return (await repository.update(rate, this.#deps.clock.now())) ? ok(rate) : err(NAME_TAKEN);
  }

  async delete(id: Uuid): Promise<Result<null, AppError>> {
    return (await this.#deps.rates().delete(id)) ? ok(null) : err(NOT_FOUND);
  }
}

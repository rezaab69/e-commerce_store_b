// The merchant's places of pickup and areas of local delivery (FUL-004; API design §10.2), in the
// store's open unit of work.
import {
  type AppError,
  appError,
  type Clock,
  err,
  type IdGenerator,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  DELIVERY_OPTIONS_MAX,
  type DeliveryFields,
  type DeliveryKind,
  type DeliveryOption,
  normalizeOption,
  optionIssues,
} from '../domain/delivery.ts';

const NOT_FOUND = notFoundError('Delivery option');

export interface DeliveryOptionRepository {
  /** One change of the store's options at a time, until the unit ends: their number is kept. */
  lock(): Promise<void>;
  /** In the order they were made. */
  all(): Promise<readonly DeliveryOption[]>;
  find(id: Uuid): Promise<DeliveryOption | null>;
  insert(option: DeliveryOption, now: Date): Promise<void>;
  update(option: DeliveryOption, now: Date): Promise<void>;
  delete(id: Uuid): Promise<boolean>;
}

export interface DeliveryOptionDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly options: () => DeliveryOptionRepository;
}

export class DeliveryOptions {
  readonly #deps: DeliveryOptionDependencies;

  constructor(deps: DeliveryOptionDependencies) {
    this.#deps = deps;
  }

  list(): Promise<readonly DeliveryOption[]> {
    return this.#deps.options().all();
  }

  async create(
    kind: DeliveryKind,
    fields: DeliveryFields,
  ): Promise<Result<DeliveryOption, AppError>> {
    const repository = this.#deps.options();
    await repository.lock();
    if ((await repository.all()).length >= DELIVERY_OPTIONS_MAX) {
      return err(
        appError(
          'conflict',
          `A store has at most ${String(DELIVERY_OPTIONS_MAX)} of these. Delete one first.`,
        ),
      );
    }
    const option = normalizeOption({ ...fields, id: this.#deps.ids.next(), kind });
    const issues = optionIssues(option);
    if (issues.length > 0) return err(validationError(issues));
    await repository.insert(option, this.#deps.clock.now());
    return ok(option);
  }

  async update(
    id: Uuid,
    changes: Partial<DeliveryFields>,
  ): Promise<Result<DeliveryOption, AppError>> {
    const repository = this.#deps.options();
    await repository.lock();
    const current = await repository.find(id);
    if (current === null) return err(NOT_FOUND);
    const option = normalizeOption({ ...current, ...changes });
    const issues = optionIssues(option);
    if (issues.length > 0) return err(validationError(issues));
    await repository.update(option, this.#deps.clock.now());
    return ok(option);
  }

  async delete(id: Uuid): Promise<Result<null, AppError>> {
    return (await this.#deps.options().delete(id)) ? ok(null) : err(NOT_FOUND);
  }
}

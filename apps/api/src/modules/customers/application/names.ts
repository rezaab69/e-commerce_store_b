// What other modules call a customer by: their name, or the email of one who never gave a name.
import type { Uuid } from '@sb/core';

import type { CustomerDependencies } from './ports.ts';

export class CustomerNames {
  readonly #deps: Pick<CustomerDependencies, 'customers'>;

  constructor(deps: Pick<CustomerDependencies, 'customers'>) {
    this.#deps = deps;
  }

  /** By identifier; those the store does not have, or no longer lists, are absent. */
  async of(ids: readonly Uuid[]): Promise<ReadonlyMap<Uuid, string>> {
    if (ids.length === 0) return new Map();
    const found = await this.#deps.customers().byIds(ids);
    return new Map(
      found.map(({ id, firstName, lastName, email }) => {
        const name = `${firstName} ${lastName}`.trim();
        return [id, name === '' ? (email ?? '') : name];
      }),
    );
  }
}

// The tax use cases over memory, for unit tests (testing strategy §7). The lock, the key of names and
// row-level security are proven by the integration tests against PostgreSQL.
import { createUuidV7Generator, manualClock, type Uuid } from '@sb/core';

import type { TaxRatePosition, TaxRateRepository } from '../application/ports.ts';
import { TaxRateUseCases } from '../application/tax-rates.ts';
import { StoreTaxes, TableTaxRates } from '../application/taxes.ts';
import { storePlace, type TaxRateRecord } from '../domain/tax-rates.ts';

const keyOf = ({ countryCode, regionCode, name, id }: TaxRatePosition) =>
  [countryCode, regionCode, name, id].join('\u0000');

class MemoryRates implements TaxRateRepository {
  readonly #rates = new Map<Uuid, TaxRateRecord>();

  #sorted(): TaxRateRecord[] {
    return [...this.#rates.values()].sort((a, b) => (keyOf(a) < keyOf(b) ? -1 : 1));
  }

  lock = () => Promise.resolve();
  count = () => Promise.resolve(this.#rates.size);
  list: TaxRateRepository['list'] = ({ limit, after }) =>
    Promise.resolve(
      this.#sorted()
        .filter((rate) => after === null || keyOf(rate) > keyOf(after))
        .slice(0, limit),
    );
  find = (id: Uuid) => Promise.resolve(this.#rates.get(id) ?? null);
  chargedAt: TaxRateRepository['chargedAt'] = ({ countryCode, regionCode }) =>
    Promise.resolve(
      this.#sorted().filter(
        (rate) => rate.countryCode === countryCode && ['', regionCode].includes(rate.regionCode),
      ),
    );
  insert = (rate: TaxRateRecord) => {
    const taken = [...this.#rates.values()].some(
      (other) => other.id !== rate.id && keyOf({ ...other, id: rate.id }) === keyOf(rate),
    );
    if (!taken) this.#rates.set(rate.id, rate);
    return Promise.resolve(!taken);
  };
  update = (rate: TaxRateRecord) => this.insert(rate);
  delete = (id: Uuid) => Promise.resolve(this.#rates.delete(id));
}

/** A store in Bavaria with prices that include tax. */
export function taxTestbed(): {
  readonly useCases: TaxRateUseCases;
  readonly taxes: StoreTaxes;
} {
  const clock = manualClock(new Date('2026-12-22T10:00:00.000Z'));
  const repository = new MemoryRates();
  return {
    useCases: new TaxRateUseCases({
      clock,
      ids: createUuidV7Generator({ clock }),
      rates: () => repository,
    }),
    taxes: new StoreTaxes(
      {
        settings: () => Promise.resolve({ pricesIncludeTax: true, taxShipping: false }),
        place: () => Promise.resolve(storePlace('DE', 'bayern')),
      },
      new TableTaxRates(() => repository),
    ),
  };
}

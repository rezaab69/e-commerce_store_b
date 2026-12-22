// What the tax use cases need (engineering standards §4): the store's rates through a repository of
// the open unit of work, how the store charges tax (tenancy), and the port behind which an
// automated tax service can replace the rate table (TAX-004; system architecture §11).
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type { TaxPlace, TaxRateFields, TaxRateRecord } from '../domain/tax-rates.ts';

/** A rate's place in the list, which is sorted by country, region and name. */
export type TaxRatePosition = Pick<TaxRateRecord, 'countryCode' | 'regionCode' | 'name' | 'id'>;

export interface TaxRateRepository {
  /** One change of the store's rates at a time, until the unit ends: their number is limited. */
  lock(): Promise<void>;
  count(): Promise<number>;
  list(query: {
    readonly limit: number;
    readonly after: TaxRatePosition | null;
  }): Promise<readonly TaxRateRecord[]>;
  find(id: Uuid): Promise<TaxRateRecord | null>;
  /** Those of the whole country, then those of the region; each by name. */
  chargedAt(place: TaxPlace): Promise<readonly TaxRateRecord[]>;
  /** `false` when the country and region have a rate of this name. */
  insert(rate: TaxRateRecord, now: Date): Promise<boolean>;
  update(rate: TaxRateRecord, now: Date): Promise<boolean>;
  delete(id: Uuid): Promise<boolean>;
}

/** The rates a sale is taxed with at its destination; none where the store charges no tax. */
export interface TaxProvider {
  ratesFor(place: TaxPlace): Promise<readonly Pick<TaxRateFields, 'name' | 'rate'>[]>;
}

export interface TaxStore {
  settings(): Promise<{ readonly pricesIncludeTax: boolean; readonly taxShipping: boolean }>;
  /** Where the store is. */
  place(): Promise<TaxPlace>;
}

export interface TaxRateDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly rates: () => TaxRateRepository;
}

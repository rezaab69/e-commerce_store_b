// How a sale is taxed (commerce flows §10), as the totals engine takes it (`PricingTaxSettings`):
// for the cart, which has no destination yet, and for the checkout (P4-WP7). The rates come from a
// `TaxProvider`; today's reads the merchant's table.
import type { SaleAddresses, TaxPlace } from '../domain/tax-rates.ts';
import type { TaxProvider, TaxRateRepository, TaxStore } from './ports.ts';

/** The merchant's table: a country's own rates and those of the region, all of them charged. */
export class TableTaxRates implements TaxProvider {
  readonly #rates: () => Pick<TaxRateRepository, 'chargedAt'>;

  constructor(rates: () => Pick<TaxRateRepository, 'chargedAt'>) {
    this.#rates = rates;
  }

  async ratesFor(place: TaxPlace): ReturnType<TaxProvider['ratesFor']> {
    return (await this.#rates().chargedAt(place)).map(({ name, rate }) => ({ name, rate }));
  }
}

export interface SaleTaxes {
  readonly pricesIncludeTax: boolean;
  readonly taxShipping: boolean;
  readonly rates: readonly { readonly name: string; readonly rate: string }[];
  /** Where the sale is taxed; `null` before the destination is known. */
  readonly place: TaxPlace | null;
}

export class StoreTaxes {
  readonly #store: TaxStore;
  readonly #provider: TaxProvider;

  constructor(store: TaxStore, provider: TaxProvider) {
    this.#store = store;
    this.#provider = provider;
  }

  /** Before the destination is known: what the store's prices mean, and no rates. */
  async beforeDestination(): Promise<SaleTaxes> {
    return { ...(await this.#store.settings()), rates: [], place: null };
  }

  /** Taxed at the shipping address, else the billing address, else where the store is. */
  async forSale({ shipping, billing }: SaleAddresses): Promise<SaleTaxes> {
    const settings = await this.#store.settings();
    const place = shipping ?? billing ?? (await this.#store.place());
    return { ...settings, rates: await this.#provider.ratesFor(place), place };
  }
}

// What it costs to ship a cart (commerce flows §11; FUL-001, FUL-003), for the checkout (P4-WP7).
// The rates come from a `ShippingRateProvider`; today's reads the store's zones.
import {
  byPrice,
  type Destination,
  type Parcel,
  rateApplies,
  type ShippedLine,
  shippedWeight,
  zoneContains,
} from '../domain/shipping.ts';
import type { OfferedRate, ShippingRateProvider, ShippingRepository } from './ports.ts';

/** The store's own tables: the active rates of the destination's zone that the parcel meets. */
export class ZoneRates implements ShippingRateProvider {
  readonly #shipping: () => Pick<ShippingRepository, 'zoneOfCountry'>;

  constructor(shipping: () => Pick<ShippingRepository, 'zoneOfCountry'>) {
    this.#shipping = shipping;
  }

  async ratesFor(destination: Destination, parcel: Parcel): Promise<readonly OfferedRate[] | null> {
    const zone = await this.#shipping().zoneOfCountry(destination.countryCode);
    if (zone === null || !zoneContains(zone, destination)) return null;
    return zone.rates
      .filter((rate) => rateApplies(rate, parcel))
      .map(({ id, name, amount, deliveryEstimate }) => ({
        code: id,
        name,
        amount,
        deliveryEstimate,
      }));
  }
}

export type ShippingQuote =
  /** Nothing of the cart ships: the shopper is not asked (FUL-003). */
  | { readonly kind: 'not_required' }
  /** The store does not ship there; or it does, but has no rate for this cart. */
  | { readonly kind: 'unavailable'; readonly reason: 'no_zone' | 'no_rate' }
  /** At least one, the cheapest first. */
  | { readonly kind: 'rates'; readonly rates: readonly OfferedRate[] };

export class ShippingQuotes {
  readonly #provider: ShippingRateProvider;

  constructor(provider: ShippingRateProvider) {
    this.#provider = provider;
  }

  /** For a cart whose goods come to `merchandiseAmount` after discounts, in minor units. */
  async quote(
    lines: readonly ShippedLine[],
    merchandiseAmount: number,
    destination: Destination,
  ): Promise<ShippingQuote> {
    const weightGrams = shippedWeight(lines);
    if (weightGrams === null) return { kind: 'not_required' };
    const rates = await this.#provider.ratesFor(destination, { merchandiseAmount, weightGrams });
    if (rates === null) return { kind: 'unavailable', reason: 'no_zone' };
    if (rates.length === 0) return { kind: 'unavailable', reason: 'no_rate' };
    return { kind: 'rates', rates: byPrice(rates) };
  }
}

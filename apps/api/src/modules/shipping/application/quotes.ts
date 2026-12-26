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
import { type DeliveryPlace, optionApplies } from '../domain/delivery.ts';
import type { DeliveryOptionRepository } from './delivery-options.ts';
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
        method: 'shipping' as const,
        instructions: '',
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
  readonly #options: () => Pick<DeliveryOptionRepository, 'all'>;

  constructor(
    provider: ShippingRateProvider,
    options: () => Pick<DeliveryOptionRepository, 'all'>,
  ) {
    this.#provider = provider;
    this.#options = options;
  }

  /** For a cart whose goods come to `merchandiseAmount` after discounts, in minor units. */
  async quote(
    lines: readonly ShippedLine[],
    merchandiseAmount: number,
    destination: DeliveryPlace,
  ): Promise<ShippingQuote> {
    const weightGrams = shippedWeight(lines);
    if (weightGrams === null) return { kind: 'not_required' };
    const rates = await this.#provider.ratesFor(destination, { merchandiseAmount, weightGrams });
    // What needs no parcel is offered beside the parcels, also where none goes (FUL-004).
    const options = (await this.#options().all())
      .filter((option) => optionApplies(option, destination, merchandiseAmount))
      .map(({ id, kind, name, amount, instructions }) => ({
        code: `${kind}:${id}`,
        name,
        amount,
        deliveryEstimate: '',
        method: kind,
        instructions,
      }));
    const offered = [...(rates ?? []), ...options];
    if (offered.length > 0) return { kind: 'rates', rates: byPrice(offered) };
    return { kind: 'unavailable', reason: rates === null ? 'no_zone' : 'no_rate' };
  }
}

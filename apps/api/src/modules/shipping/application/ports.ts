// What the shipping use cases need (engineering standards §4): the store's zones and rates through a
// repository of the open unit of work, and the port behind which carriers' own prices can join the
// store's tables later (system architecture §11).
import type { Clock, IdGenerator, Uuid } from '@sb/core';

import type {
  Destination,
  Parcel,
  ShippingRate,
  ShippingZone,
  ZoneCountry,
} from '../domain/shipping.ts';

export interface ZoneFields {
  readonly name: string;
  readonly countries: readonly ZoneCountry[];
}

/** A zone's place in the list. */
export interface ZonePosition {
  readonly position: number;
  readonly id: Uuid;
}

export type ListedZone = ShippingZone & { readonly position: number };

export interface ShippingRepository {
  /**
   * One change of the store's zones and rates at a time, until the unit ends: a country is in one
   * zone, and the counts are kept, whatever happens at once.
   */
  lock(): Promise<void>;
  /** In the order they were made, with their rates. */
  zones(query: {
    readonly limit: number;
    readonly after: ZonePosition | null;
  }): Promise<readonly ListedZone[]>;
  zone(id: Uuid): Promise<ShippingZone | null>;
  /** The zone that ships to the country, or to some of its regions. */
  zoneOfCountry(countryCode: string): Promise<ShippingZone | null>;
  /** Of every zone but `except`: the countries, and how many zones there are. */
  othersThan(
    except: Uuid | null,
  ): Promise<{ readonly zones: number; readonly countries: ReadonlySet<string> }>;
  insertZone(id: Uuid, zone: ZoneFields, now: Date): Promise<void>;
  updateZone(id: Uuid, zone: ZoneFields, now: Date): Promise<void>;
  /** With its rates; `false` when there is none. */
  deleteZone(id: Uuid): Promise<boolean>;
  rate(id: Uuid): Promise<ShippingRate | null>;
  insertRate(rate: ShippingRate, now: Date): Promise<void>;
  updateRate(rate: ShippingRate, now: Date): Promise<void>;
  deleteRate(id: Uuid): Promise<boolean>;
}

/** A way to ship a cart, as the shopper chooses it. */
export interface OfferedRate {
  /** Names the rate in the provider: the choice is stored with it. */
  readonly code: string;
  readonly name: string;
  readonly amount: number;
  readonly deliveryEstimate: string;
  /** How the order then reaches the shopper (FUL-004). */
  readonly method: 'shipping' | 'pickup' | 'local_delivery';
  /** Where and when to collect it, or how it is brought; empty for a parcel. */
  readonly instructions: string;
}

/** Prices a parcel to a destination, in minor units of the store's currency. */
export interface ShippingRateProvider {
  /** `null` when the store does not ship there. In no particular order. */
  ratesFor(destination: Destination, parcel: Parcel): Promise<readonly OfferedRate[] | null>;
}

export interface ShippingDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly shipping: () => ShippingRepository;
}

// The shipping use cases over memory, for unit tests (testing strategy §7). The lock, the constraints
// and row-level security are proven by the integration tests against PostgreSQL.
import { createUuidV7Generator, manualClock, type IdGenerator, type Uuid } from '@sb/core';

import type { ShippingRepository, ZoneFields } from '../application/ports.ts';
import { ShippingQuotes, ZoneRates } from '../application/quotes.ts';
import { ShippingUseCases } from '../application/shipping.ts';
import { byPrice, type ShippingRate, type ShippingZone } from '../domain/shipping.ts';

class MemoryShipping implements ShippingRepository {
  readonly #zones = new Map<Uuid, ZoneFields>();
  readonly #rates = new Map<Uuid, ShippingRate>();

  #zone(id: Uuid): ShippingZone | null {
    const fields = this.#zones.get(id);
    if (fields === undefined) return null;
    return {
      id,
      ...fields,
      rates: byPrice([...this.#rates.values()].filter(({ zoneId }) => zoneId === id)),
    };
  }

  #all(): ShippingZone[] {
    return [...this.#zones.keys()].flatMap((id) => this.#zone(id) ?? []);
  }

  lock = () => Promise.resolve();
  zones: ShippingRepository['zones'] = ({ limit, after }) =>
    Promise.resolve(
      this.#all()
        .map((zone, position) => ({ ...zone, position }))
        .filter(({ position }) => after === null || position > after.position)
        .slice(0, limit),
    );
  zone = (id: Uuid) => Promise.resolve(this.#zone(id));
  zoneOfCountry = (code: string) =>
    Promise.resolve(
      this.#all().find(({ countries }) =>
        countries.some(({ countryCode }) => countryCode === code),
      ) ?? null,
    );
  othersThan = (except: Uuid | null) => {
    const others = this.#all().filter(({ id }) => id !== except);
    const countries = others.flatMap((zone) => zone.countries.map((entry) => entry.countryCode));
    return Promise.resolve({ zones: others.length, countries: new Set(countries) });
  };
  insertZone = (id: Uuid, zone: ZoneFields) => {
    this.#zones.set(id, zone);
    return Promise.resolve();
  };
  updateZone = (id: Uuid, zone: ZoneFields) => this.insertZone(id, zone);
  deleteZone = (id: Uuid) => {
    for (const rate of this.#rates.values()) if (rate.zoneId === id) this.#rates.delete(rate.id);
    return Promise.resolve(this.#zones.delete(id));
  };
  rate = (id: Uuid) => Promise.resolve(this.#rates.get(id) ?? null);
  insertRate = (rate: ShippingRate) => {
    this.#rates.set(rate.id, rate);
    return Promise.resolve();
  };
  updateRate = (rate: ShippingRate) => this.insertRate(rate);
  deleteRate = (id: Uuid) => Promise.resolve(this.#rates.delete(id));
}

export function shippingTestbed(): {
  readonly ids: IdGenerator;
  readonly useCases: ShippingUseCases;
  readonly quotes: ShippingQuotes;
} {
  const clock = manualClock(new Date('2026-12-22T10:00:00.000Z'));
  const repository = new MemoryShipping();
  const ids = createUuidV7Generator({ clock });
  return {
    ids,
    useCases: new ShippingUseCases({ clock, ids, shipping: () => repository }),
    quotes: new ShippingQuotes(new ZoneRates(() => repository)),
  };
}

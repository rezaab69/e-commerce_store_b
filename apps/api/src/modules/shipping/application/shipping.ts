// The merchant's zones and rates (FUL-001; API design §10.2), in the store's unit of work, which the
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
  normalizeRate,
  type RateFields,
  rateIssues,
  RATES_MAX,
  type ShippingRate,
  type ShippingZone,
  takenIssues,
  type ZoneCountry,
  zoneIssues,
  ZONES_MAX,
} from '../domain/shipping.ts';
import type { ListedZone, ShippingDependencies, ZoneFields, ZonePosition } from './ports.ts';

const ZONE_NOT_FOUND = notFoundError('Shipping zone');
const RATE_NOT_FOUND = notFoundError('Shipping rate');

function tooMany(what: string, max: number): AppError {
  return appError('conflict', `${what} at most ${String(max)}. Delete one first.`);
}

export class ShippingUseCases {
  readonly #deps: ShippingDependencies;

  constructor(deps: ShippingDependencies) {
    this.#deps = deps;
  }

  listZones(limit: number, after: ZonePosition | null): Promise<readonly ListedZone[]> {
    return this.#deps.shipping().zones({ limit, after });
  }

  async zone(id: Uuid): Promise<Result<ShippingZone, AppError>> {
    const zone = await this.#deps.shipping().zone(id);
    return zone === null ? err(ZONE_NOT_FOUND) : ok(zone);
  }

  async createZone(fields: ZoneFields): Promise<Result<ShippingZone, AppError>> {
    const repository = this.#deps.shipping();
    await repository.lock();
    const others = await repository.othersThan(null);
    if (others.zones >= ZONES_MAX) return err(tooMany('A store has', ZONES_MAX));
    const refusal = refusalOf(fields.countries, others.countries);
    if (refusal !== null) return err(refusal);
    const id = this.#deps.ids.next();
    await repository.insertZone(id, fields, this.#deps.clock.now());
    return ok({ id, ...fields, rates: [] });
  }

  async updateZone(
    id: Uuid,
    changes: Partial<ZoneFields>,
  ): Promise<Result<ShippingZone, AppError>> {
    const repository = this.#deps.shipping();
    await repository.lock();
    const current = await repository.zone(id);
    if (current === null) return err(ZONE_NOT_FOUND);
    if (changes.countries !== undefined) {
      const { countries } = await repository.othersThan(id);
      const refusal = refusalOf(changes.countries, countries);
      if (refusal !== null) return err(refusal);
    }
    const next = { ...current, ...changes };
    await repository.updateZone(
      id,
      { name: next.name, countries: next.countries },
      this.#deps.clock.now(),
    );
    return ok(next);
  }

  async deleteZone(id: Uuid): Promise<Result<null, AppError>> {
    return (await this.#deps.shipping().deleteZone(id)) ? ok(null) : err(ZONE_NOT_FOUND);
  }

  async createRate(zoneId: Uuid, fields: RateFields): Promise<Result<ShippingRate, AppError>> {
    const repository = this.#deps.shipping();
    await repository.lock();
    const zone = await repository.zone(zoneId);
    if (zone === null) return err(ZONE_NOT_FOUND);
    if (zone.rates.length >= RATES_MAX) return err(tooMany('A zone has', RATES_MAX));
    const rate = normalizeRate({ ...fields, id: this.#deps.ids.next(), zoneId });
    const issues = rateIssues(rate);
    if (issues.length > 0) return err(validationError(issues));
    await repository.insertRate(rate, this.#deps.clock.now());
    return ok(rate);
  }

  async updateRate(
    id: Uuid,
    changes: Partial<RateFields>,
  ): Promise<Result<ShippingRate, AppError>> {
    const repository = this.#deps.shipping();
    await repository.lock();
    const current = await repository.rate(id);
    if (current === null) return err(RATE_NOT_FOUND);
    const rate = normalizeRate({ ...current, ...changes });
    const issues = rateIssues(rate);
    if (issues.length > 0) return err(validationError(issues));
    await repository.updateRate(rate, this.#deps.clock.now());
    return ok(rate);
  }

  /** Whether the store ships to the country, or a region of it, at one active rate at least. */
  async shipsTo(countryCode: string): Promise<boolean> {
    const zone = await this.#deps.shipping().zoneOfCountry(countryCode);
    return zone?.rates.some(({ isActive }) => isActive) ?? false;
  }

  async deleteRate(id: Uuid): Promise<Result<null, AppError>> {
    return (await this.#deps.shipping().deleteRate(id)) ? ok(null) : err(RATE_NOT_FOUND);
  }
}

function refusalOf(
  countries: readonly ZoneCountry[],
  others: ReadonlySet<string>,
): AppError | null {
  const issues = zoneIssues(countries);
  if (issues.length > 0) return validationError(issues);
  const taken = takenIssues(countries, others);
  return taken.length === 0
    ? null
    : appError('conflict', 'A country can be in one shipping zone only.', { issues: taken });
}

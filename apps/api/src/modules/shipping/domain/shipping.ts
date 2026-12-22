// The rules of shipping (commerce flows §11; FUL-001, FUL-003): what a zone covers, when a rate
// applies, and which of a zone's rates a cart is offered.
import type { FieldIssue, Uuid } from '@sb/core';
import { addressFormat, isAddressCountry } from '@sb/core/addresses';

/** As the contract's limits; a test compares them. */
export const ZONES_MAX = 50;
export const RATES_MAX = 50;

export interface ZoneCountry {
  readonly countryCode: string;
  /** Empty for the whole country. */
  readonly regionCodes: readonly string[];
}

type RateKind = 'flat' | 'price_based' | 'weight_based';

export interface RateFields {
  readonly name: string;
  readonly kind: RateKind;
  /** In minor units of the store's currency; zero is free. */
  readonly amount: number;
  /** From this value on (minor units or grams); `null` on a flat rate. */
  readonly minValue: number | null;
  /** Below this value; `null` without a limit. */
  readonly maxValue: number | null;
  readonly deliveryEstimate: string;
  readonly isActive: boolean;
}

export interface ShippingRate extends RateFields {
  readonly id: Uuid;
  readonly zoneId: Uuid;
}

export interface ShippingZone {
  readonly id: Uuid;
  readonly name: string;
  readonly countries: readonly ZoneCountry[];
  readonly rates: readonly ShippingRate[];
}

/** Where a parcel goes: a country and the code of its region, empty when it has none. */
export interface Destination {
  readonly countryCode: string;
  readonly regionCode: string;
}

/** What the conditions of rates look at. */
export interface Parcel {
  /** The goods after discounts, in minor units. */
  readonly merchandiseAmount: number;
  /** The lines that ship. */
  readonly weightGrams: number;
}

function issue(path: string, code: string, message: string): FieldIssue {
  return { path, code, message };
}

/** What is wrong with the countries of a zone: each exists, once, and so do its regions. */
export function zoneIssues(countries: readonly ZoneCountry[]): readonly FieldIssue[] {
  const seen = new Set<string>();
  return countries.flatMap(({ countryCode, regionCodes }, index) => {
    const path = `countries[${String(index)}]`;
    if (!isAddressCountry(countryCode)) {
      return [issue(`${path}.countryCode`, 'unknown_country', 'Choose a country.')];
    }
    if (seen.has(countryCode)) {
      return [issue(`${path}.countryCode`, 'duplicate', 'This country is listed twice.')];
    }
    seen.add(countryCode);
    const known = new Set(addressFormat(countryCode).regions.map(({ code }) => code));
    return regionCodes.every((code) => known.has(code))
      ? []
      : [issue(`${path}.regionCodes`, 'unknown_region', 'Choose regions of the country.')];
  });
}

/** Of `countries`, the places in the list of those `taken` by another zone. */
export function takenIssues(
  countries: readonly ZoneCountry[],
  taken: ReadonlySet<string>,
): readonly FieldIssue[] {
  return countries.flatMap(({ countryCode }, index) =>
    taken.has(countryCode)
      ? [
          issue(
            `countries[${String(index)}].countryCode`,
            'taken',
            'This country is in another zone.',
          ),
        ]
      : [],
  );
}

/** A flat rate has no range; another starts at zero unless it says otherwise. */
export function normalizeRate<T extends RateFields>(rate: T): T {
  return rate.kind === 'flat'
    ? { ...rate, minValue: null, maxValue: null }
    : { ...rate, minValue: rate.minValue ?? 0 };
}

/** What is wrong with a normalized rate. */
export function rateIssues({ minValue, maxValue }: RateFields): readonly FieldIssue[] {
  return maxValue !== null && maxValue <= (minValue ?? 0)
    ? [issue('maxValue', 'below_minimum', 'The upper limit must be above the lower one.')]
    : [];
}

export function zoneContains(
  { countries }: Pick<ShippingZone, 'countries'>,
  { countryCode, regionCode }: Destination,
): boolean {
  return countries.some(
    (country) =>
      country.countryCode === countryCode &&
      (country.regionCodes.length === 0 || country.regionCodes.includes(regionCode)),
  );
}

/** Whether the rate is offered: active, and the parcel within its range. */
export function rateApplies(rate: RateFields, parcel: Parcel): boolean {
  if (!rate.isActive) return false;
  if (rate.kind === 'flat') return true;
  const value = rate.kind === 'price_based' ? parcel.merchandiseAmount : parcel.weightGrams;
  return value >= (rate.minValue ?? 0) && (rate.maxValue === null || value < rate.maxValue);
}

/** The cheapest first; of the same price, by name. */
export function byPrice<T extends { readonly amount: number; readonly name: string }>(
  rates: readonly T[],
): readonly T[] {
  return rates.toSorted((a, b) => {
    if (a.amount === b.amount) return a.name.localeCompare(b.name);
    return a.amount < b.amount ? -1 : 1;
  });
}

export interface ShippedLine {
  readonly quantity: number;
  readonly requiresShipping: boolean;
  /** `null` when the merchant gave none: it counts as nothing. */
  readonly weightGrams: number | null;
}

/** The weight of the lines that ship; `null` when none does (FUL-003). */
export function shippedWeight(lines: readonly ShippedLine[]): number | null {
  const shipped = lines.filter(({ requiresShipping }) => requiresShipping);
  if (shipped.length === 0) return null;
  return shipped.reduce((sum, line) => sum + line.quantity * (line.weightGrams ?? 0), 0);
}

// Ways to get an order without a parcel (FUL-004; commerce flows §11): collected at a place of the
// store, or brought by the store itself within an area.
import type { FieldIssue, Uuid } from '@sb/core';
import { addressFormat, isAddressCountry } from '@sb/core/addresses';

/** As the contract's limit; a test compares them. */
export const DELIVERY_OPTIONS_MAX = 50;

export type DeliveryKind = 'pickup' | 'local_delivery';

export interface DeliveryFields {
  readonly name: string;
  /** In minor units of the store's currency; zero is free. */
  readonly amount: number;
  /** Where and when to collect it, or how it is brought. */
  readonly instructions: string;
  /** The area of a delivery; all empty for a pickup, which is offered everywhere. */
  readonly countryCode: string;
  readonly regionCode: string;
  readonly cities: readonly string[];
  readonly postalPrefixes: readonly string[];
  /** Goods worth this much after discounts, in minor units. */
  readonly minOrderAmount: number;
  readonly isActive: boolean;
}

export interface DeliveryOption extends DeliveryFields {
  readonly id: Uuid;
  readonly kind: DeliveryKind;
}

/** Where an order goes, as closely as an area is described. */
export interface DeliveryPlace {
  readonly countryCode: string;
  readonly regionCode: string;
  readonly city?: string;
  readonly postalCode?: string;
}

/** A pickup has no area; a delivery names each city and prefix once. */
export function normalizeOption<T extends DeliveryOption>(option: T): T {
  if (option.kind === 'pickup') {
    return { ...option, countryCode: '', regionCode: '', cities: [], postalPrefixes: [] };
  }
  const once = (values: readonly string[], same: (value: string) => string) => [
    ...new Map(values.map((value) => [same(value), value])).values(),
  ];
  return {
    ...option,
    cities: once(option.cities, compared),
    postalPrefixes: once(option.postalPrefixes, comparedCode),
  };
}

/** What is wrong with a normalized option. */
export function optionIssues({
  kind,
  countryCode,
  regionCode,
}: DeliveryOption): readonly FieldIssue[] {
  if (kind === 'pickup') return [];
  if (!isAddressCountry(countryCode)) {
    return [{ path: 'countryCode', code: 'unknown_country', message: 'Choose a country.' }];
  }
  const known = addressFormat(countryCode).regions.some(({ code }) => code === regionCode);
  return regionCode === '' || known
    ? []
    : [{ path: 'regionCode', code: 'unknown_region', message: 'Choose a region of the country.' }];
}

/** Letters alone tell places apart: neither their case, their accents nor their spaces do. */
function compared(name: string): string {
  return name
    .normalize('NFKD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/[\s\u200c-]+/gu, ' ')
    .trim();
}

/** A postal code in Latin digits, without what separates its parts. */
function comparedCode(code: string): string {
  return code
    .replaceAll(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06_f0))
    .replaceAll(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x06_60))
    .replaceAll(/[\s-]/g, '')
    .toUpperCase();
}

/** Whether the option is offered for goods worth `merchandiseAmount` that go to `place`. */
export function optionApplies(
  option: DeliveryOption,
  place: DeliveryPlace,
  merchandiseAmount: number,
): boolean {
  if (!option.isActive || merchandiseAmount < option.minOrderAmount) return false;
  if (option.kind === 'pickup') return true;
  const { cities, countryCode, postalPrefixes, regionCode } = option;
  if (countryCode !== place.countryCode) return false;
  if (regionCode !== '' && regionCode !== place.regionCode) return false;
  const city = compared(place.city ?? '');
  if (cities.length > 0 && !cities.some((name) => compared(name) === city)) return false;
  const code = comparedCode(place.postalCode ?? '');
  return (
    postalPrefixes.length === 0 ||
    postalPrefixes.some((prefix) => code.startsWith(comparedCode(prefix)))
  );
}

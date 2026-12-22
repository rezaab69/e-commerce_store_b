// The rules of tax rates (commerce flows §10; TAX-002): where a rate can be charged, and the places
// a sale can be taxed at.
import type { FieldIssue, Uuid } from '@sb/core';
import { addressFormat, findRegion, isAddressCountry } from '@sb/core/addresses';

/** As the contract's `TAX_RATES_MAX`; a test compares them. */
export const TAX_RATES_LIMIT = 500;

export interface TaxRateFields {
  readonly countryCode: string;
  /** Empty for the whole country. */
  readonly regionCode: string;
  readonly name: string;
  /** A decimal fraction: `0.2` is 20%. */
  readonly rate: string;
}

export interface TaxRateRecord extends TaxRateFields {
  readonly id: Uuid;
}

/** A place a sale is taxed at. */
export interface TaxPlace {
  readonly countryCode: string;
  readonly regionCode: string;
}

/** What is wrong with where a rate is charged. */
export function taxRateIssues({ countryCode, regionCode }: TaxPlace): readonly FieldIssue[] {
  if (!isAddressCountry(countryCode)) {
    return [{ path: 'countryCode', code: 'unknown_country', message: 'Choose a country.' }];
  }
  const known =
    regionCode === '' || addressFormat(countryCode).regions.some(({ code }) => code === regionCode);
  return known
    ? []
    : [{ path: 'regionCode', code: 'unknown_region', message: 'Choose a region of the country.' }];
}

/** The addresses a checkout knows; `null` for one it does not. */
export interface SaleAddresses {
  /** `null` too when nothing of the sale ships. */
  readonly shipping: TaxPlace | null;
  readonly billing: TaxPlace | null;
}

/** The store’s place, its region written as the merchant likes: a name or a code. */
export function storePlace(countryCode: string, region: string): TaxPlace {
  return { countryCode, regionCode: findRegion(countryCode, region)?.code ?? '' };
}

/** `0.19` for `0.190000`: a decimal without the zeros the database adds. */
export function shortDecimal(rate: string): string {
  return rate.includes('.') ? rate.replace(/0{1,6}$/, '').replace(/\.$/, '') : rate;
}

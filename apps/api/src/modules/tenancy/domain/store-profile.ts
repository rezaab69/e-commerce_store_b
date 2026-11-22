// The profile a store is created with (TEN-002): a name, and the country, currency, time zone
// and default language that commerce and the storefront depend on. The contract checks the
// shape; this checks that each value names something real.
import { type FieldIssue, isCurrencyCode } from '@sb/core';

const NAME_MAX_LENGTH = 100;

/** Region codes that are not countries: groupings and the private-use and unknown codes. */
const NOT_COUNTRIES: ReadonlySet<string> = new Set(['EU', 'EZ', 'UN', 'QO', 'XA', 'XB', 'ZZ']);

const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });

export interface StoreProfileInput {
  readonly name?: string | undefined;
  readonly countryCode?: string | undefined;
  readonly currencyCode?: string | undefined;
  readonly timezone?: string | undefined;
  readonly defaultLocale?: string | undefined;
}

function isCountryCode(code: string): boolean {
  return /^[A-Z]{2}$/.test(code) && !NOT_COUNTRIES.has(code) && regions.of(code) !== undefined;
}

function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function isLocale(tag: string): boolean {
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
}

/** What is wrong with the given fields; fields left out are not checked. */
export function storeProfileIssues(input: StoreProfileInput): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length === 0) issues.push(issue('name', 'too_small', 'Give the store a name.'));
    if (name.length > NAME_MAX_LENGTH) {
      issues.push(issue('name', 'too_big', `Use at most ${String(NAME_MAX_LENGTH)} characters.`));
    }
  }
  if (input.countryCode !== undefined && !isCountryCode(input.countryCode)) {
    issues.push(issue('countryCode', 'unknown_country', 'Choose a country.'));
  }
  if (input.currencyCode !== undefined && !isCurrencyCode(input.currencyCode)) {
    issues.push(issue('currencyCode', 'unknown_currency', 'Choose a currency.'));
  }
  if (input.timezone !== undefined && !isTimeZone(input.timezone)) {
    issues.push(issue('timezone', 'unknown_time_zone', 'Choose a time zone.'));
  }
  if (input.defaultLocale !== undefined && !isLocale(input.defaultLocale)) {
    issues.push(issue('defaultLocale', 'unknown_locale', 'Choose a language.'));
  }
  return issues;
}

function issue(path: string, code: string, message: string): FieldIssue {
  return { path, code, message };
}

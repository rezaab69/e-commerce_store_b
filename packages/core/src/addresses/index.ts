// Postal addresses of every country (CHK-003, I18N-002; P4.4.1): which fields an address has, in
// which order and under which names, which are required, the regions to choose from and what a
// postal code looks like. The API, the admin and the storefront check with these same functions. An
// entry point of its own, `@sb/core/addresses`, because of the size of the data.
import type { FieldIssue } from '../errors.ts';
import { COUNTRY_ROWS } from './country-data.ts';
import type { CountryRow } from './country-row.ts';

export interface PostalAddress {
  readonly address1: string;
  readonly address2: string;
  readonly city: string;
  /** The code of one of the country's regions; empty where the country has none. */
  readonly regionCode: string;
  readonly postalCode: string;
  /** ISO 3166-1 alpha-2. */
  readonly countryCode: string;
}

/** The fields whose presence, order and names depend on the country. */
export type AddressFieldName = Exclude<keyof PostalAddress, 'countryCode'>;

export interface AddressField {
  readonly name: AddressFieldName;
  readonly required: boolean;
}

/** What a country calls its regions; a form translates it. */
export type RegionLabel =
  | 'area'
  | 'county'
  | 'department'
  | 'district'
  | 'do_si'
  | 'emirate'
  | 'island'
  | 'oblast'
  | 'parish'
  | 'prefecture'
  | 'province'
  | 'state';
export type PostalLabel = 'eircode' | 'pin' | 'postal' | 'zip';
export type CityLabel = 'city' | 'district' | 'post_town' | 'suburb';

export interface Region {
  /** The part after the country in ISO 3166-2, such as `CA`; one made from the name otherwise. */
  readonly code: string;
  /** In the country's language. */
  readonly name: string;
  readonly latinName: string;
}

export interface AddressFormat {
  /** In the order the country writes them. */
  readonly fields: readonly AddressField[];
  readonly regionLabel: RegionLabel;
  readonly postalLabel: PostalLabel;
  readonly cityLabel: CityLabel;
  /** A postal code of the country, to show what one looks like. */
  readonly postalExample: string | null;
  /** Empty where an address names no region. */
  readonly regions: readonly Region[];
}

/** How an address is written where nothing better is known. */
const PLAIN: CountryRow = { format: '%N%n%O%n%A%n%C', required: 'AC' };

function rowOf(countryCode: string): CountryRow {
  return isAddressCountry(countryCode) ? (COUNTRY_ROWS[countryCode] ?? PLAIN) : PLAIN;
}

function regionsOf({ regions }: CountryRow): readonly Region[] {
  if (regions === undefined) return [];
  return regions.split('|').map((entry) => {
    const [code = '', name = '', latinName = name] = entry.split('=');
    return { code, name, latinName };
  });
}

/** Every country an address can be in, by code. */
export function addressCountries(): readonly string[] {
  return Object.keys(COUNTRY_ROWS);
}

export function isAddressCountry(code: string): boolean {
  return Object.hasOwn(COUNTRY_ROWS, code);
}

/** The form of the country's addresses; a plain one for a code that is no country. */
export function addressFormat(countryCode: string): AddressFormat {
  const row = rowOf(countryCode);
  const regions = regionsOf(row);
  const fields: AddressField[] = [];
  for (const [, part = ''] of row.format.matchAll(/%([ACSZ])/g)) {
    const required = row.required.includes(part);
    if (part === 'A') {
      fields.push({ name: 'address1', required: true }, { name: 'address2', required: false });
    } else if (part === 'C') {
      fields.push({ name: 'city', required });
    } else if (part === 'Z') {
      fields.push({ name: 'postalCode', required });
    } else if (regions.length > 0) {
      fields.push({ name: 'regionCode', required });
    }
  }
  return {
    fields,
    // Verified boundary: the test of every country reads these labels from the generated data.
    regionLabel: (row.regionLabel ?? 'province') as RegionLabel,
    postalLabel: (row.postalLabel ?? 'postal') as PostalLabel,
    cityLabel: (row.cityLabel ?? 'city') as CityLabel,
    postalExample: row.postalExample ?? null,
    regions,
  };
}

/** Without case and accents, so that `malaga` finds Málaga. */
function plain(text: string): string {
  return text.trim().normalize('NFD').replaceAll(/\p{M}/gu, '').toLowerCase();
}

/** The region of the country with this code or name, in either script; `null` when none has it. */
export function findRegion(countryCode: string, text: string): Region | null {
  const wanted = plain(text);
  if (wanted === '') return null;
  const regions = regionsOf(rowOf(countryCode));
  return (
    regions.find(({ code }) => plain(code) === wanted) ??
    regions.find(({ name, latinName }) => plain(name) === wanted || plain(latinName) === wanted) ??
    null
  );
}

/**
 * The address as its country writes it: trimmed, the postal code in capitals, and the region by its
 * code, whichever of its names was given. A region is dropped where the country has none.
 */
export function normalizeAddress<T extends PostalAddress>(address: T): T {
  const { countryCode } = address;
  const regionCode = address.regionCode.trim();
  const hasRegions = rowOf(countryCode).regions !== undefined;
  return {
    ...address,
    address1: address.address1.trim(),
    address2: address.address2.trim(),
    city: address.city.trim(),
    postalCode: address.postalCode.trim().toUpperCase(),
    regionCode: hasRegions ? (findRegion(countryCode, regionCode)?.code ?? regionCode) : '',
  };
}

function issueOf(
  name: AddressFieldName,
  value: string,
  row: CountryRow,
  format: AddressFormat,
): FieldIssue | null {
  if (name === 'regionCode' && !format.regions.some(({ code }) => code === value)) {
    return { path: name, code: 'unknown_region', message: 'Choose a region of the country.' };
  }
  if (
    name === 'postalCode' &&
    row.postalCode !== undefined &&
    !new RegExp(`^(?:${row.postalCode})$`).test(value)
  ) {
    const example = format.postalExample === null ? '' : `, such as ${format.postalExample}`;
    return {
      path: name,
      code: 'invalid_postal_code',
      message: `Use a postal code of the country${example}.`,
    };
  }
  return null;
}

/** What is wrong with a normalized address (`normalizeAddress`), in the order of its fields. */
export function addressIssues(address: PostalAddress): readonly FieldIssue[] {
  if (!isAddressCountry(address.countryCode)) {
    return [{ path: 'countryCode', code: 'unknown_country', message: 'Choose a country.' }];
  }
  const row = rowOf(address.countryCode);
  const format = addressFormat(address.countryCode);
  return format.fields.flatMap(({ name, required }): readonly FieldIssue[] => {
    const value = address[name].trim();
    if (value === '') {
      return required ? [{ path: name, code: 'required', message: 'Fill in this field.' }] : [];
    }
    const issue = issueOf(name, value, row, format);
    return issue === null ? [] : [issue];
  });
}

function readsLocal(row: CountryRow, locale: string): boolean {
  const language = (tag: string) => tag.split('-')[0]?.toLowerCase();
  return row.language !== undefined && language(row.language) === language(locale);
}

/** A region's name for a reader of `locale`; the code itself when the country has no such region. */
export function regionName(countryCode: string, regionCode: string, locale: string): string {
  const row = rowOf(countryCode);
  const region = regionsOf(row).find(({ code }) => code === regionCode);
  if (region === undefined) return regionCode;
  return readsLocal(row, locale) ? region.name : region.latinName;
}

/** The regions of a country to choose from, by name, for a reader of `locale`. */
export function regionOptions(
  countryCode: string,
  locale: string,
): readonly { readonly value: string; readonly label: string }[] {
  const row = rowOf(countryCode);
  const local = readsLocal(row, locale);
  return regionsOf(row)
    .map(({ code, name, latinName }) => ({ value: code, label: local ? name : latinName }))
    .toSorted((a, b) => a.label.localeCompare(b.label, locale));
}

/**
 * The lines of an address in its country's order, for a reader of `locale`. Without the country,
 * whose name the caller adds in the reader's language.
 */
export function addressLines(
  address: PostalAddress & { readonly name?: string; readonly company?: string },
  locale: string,
): readonly string[] {
  const row = rowOf(address.countryCode);
  const { regionCode, countryCode } = address;
  const region =
    row.printRegionCode === true ? regionCode : regionName(countryCode, regionCode, locale);
  const parts: Record<string, string> = {
    N: address.name ?? '',
    O: address.company ?? '',
    A: [address.address1, address.address2].filter((line) => line.trim() !== '').join('\n'),
    C: address.city,
    S: region,
    Z: address.postalCode,
  };
  const format = readsLocal(row, locale) ? row.format : (row.latinFormat ?? row.format);
  const lines = format.split('%n').flatMap((template) => {
    const used = [...template.matchAll(/%([A-Z])/g)].some(([, part = '']) => parts[part]?.trim());
    if (!used) return [];
    return (
      template
        .replaceAll(/%([A-Z])/g, (_, part: string) => parts[part]?.trim() ?? '')
        .split('\n')
        // What stood between two parts, of which one is empty.
        .map((line) => line.replaceAll(/^[\s,/-]+|[\s,/-]+$/g, '').replaceAll(/\s{2,}/g, ' '))
        .filter((line) => line !== '')
    );
  });
  const rest = ['C', 'S', 'Z']
    .filter((part) => !format.includes(`%${part}`))
    .map((part) => parts[part]?.trim() ?? '')
    .filter((text) => text !== '');
  return rest.length === 0 ? lines : [...lines, rest.join(' ')];
}

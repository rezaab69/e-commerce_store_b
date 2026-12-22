// `pnpm gen:address-data` writes packages/core/src/addresses/country-data.ts from the address metadata of Google's libaddressinput
// (https://github.com/google/libaddressinput), which browsers and Android build address forms from.
// Its data is licensed under CC BY 4.0. Run it to take over corrections, then review the diff.

const SOURCE = 'https://chromium-i18n.appspot.com/ssl-address/data';
const PARALLEL = 6;

/**
 * Regions the source lists under a country though ISO 3166 does not: those that have a country code
 * of their own, and those ISO 3166-2 lists under Ukraine.
 */
const NOT_REGIONS: Readonly<Record<string, ReadonlySet<string>>> = {
  CN: new Set(['香港', '澳门', '台湾']),
  RU: new Set(['Автономна Республіка Крим', 'Севастополь']),
};

const LATIN = /^[\p{Script=Latin}\P{L}]+$/u;

export type Source = Readonly<Record<string, string | undefined>>;

type Read = (path: string) => Promise<Source>;

export async function readSource(path: string): Promise<Source> {
  const response = await fetch(`${SOURCE}${path}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${path}: ${String(response.status)}`);
  return (await response.json()) as Source;
}

const list = (value: string | undefined) => value?.split('~') ?? [];

/** The entry of a list, in which a missing one is an empty string. */
const entry = (values: readonly string[] | undefined, index: number) => {
  const value = values?.[index];
  return value === '' ? undefined : value;
};

/** A stable code for a region ISO 3166-2 has none for, from its name in Latin script. */
function codeFrom(name: string): string {
  const code = name
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toUpperCase()
    .replaceAll(/[^A-Z0-9]+/g, '-')
    .replaceAll(/^-|-$/g, '');
  if (code === '') throw new Error(`No code can be made from ${name}`);
  return code;
}

interface Regions {
  /** Whether an envelope shows the region's code, as in the United States, rather than its name. */
  readonly printCode: boolean;
  /** `code=name`, and `=Latin name` where the name is in another script. */
  readonly entries: readonly string[];
}

function regionsOf(country: string, data: Source): Regions | null {
  const keys = list(data.sub_keys);
  // Without a region in the address the list would never be asked for.
  if (keys.length === 0 || !data.fmt?.includes('%S')) return null;
  const [iso, names, latin] = [data.sub_isoids, data.sub_names, data.sub_lnames].map(list);
  const regions = keys.flatMap((key, index) => {
    if (NOT_REGIONS[country]?.has(key) === true) return [];
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- one character class over names of a fixed source, in a developer's command
    const name = entry(names, index) ?? key;
    // Some countries give the Latin name as the key, next to a name in their own script.
    const latinName = entry(latin, index) ?? (LATIN.test(name) ? name : key);
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- one character class over names of a fixed source, in a developer's command
    const code = entry(iso, index) ?? (/^[A-Z]{1,3}$/.test(key) ? key : codeFrom(latinName));
    return [{ key, code, name, latinName }];
  });
  if (new Set(regions.map(({ code }) => code)).size !== regions.length) {
    throw new Error(`${country} has two regions of one code`);
  }
  const entries = regions.map(({ code, name, latinName }) =>
    [code, name, ...(latinName === name ? [] : [latinName])].join('='),
  );
  if (entries.some((text) => text.includes('|') || text.split('=').length > 3)) {
    throw new Error(`${country} has a region named with a separator`);
  }
  return { printCode: regions.every(({ key, code }) => key === code), entries };
}

function rowOf(country: string, data: Source, defaults: Source) {
  const regions = regionsOf(country, data);
  const format = data.fmt ?? defaults.fmt ?? '';
  // Only the parts a form asks for: a region without a list to choose from is left out.
  const required = Array.from(data.require ?? defaults.require ?? '').filter(
    (part) => 'ACZ'.includes(part) || (part === 'S' && regions !== null),
  );
  return {
    format,
    ...(data.lfmt === undefined || data.lfmt === format ? {} : { latinFormat: data.lfmt }),
    required: required.join(''),
    ...(data.lang === undefined ? {} : { language: data.lang }),
    ...(data.zip === undefined || !format.includes('%Z')
      ? {}
      : { postalCode: data.zip, postalExample: list(data.zipex?.replaceAll(',', '~'))[0] }),
    ...(data.zip_name_type === undefined ? {} : { postalLabel: data.zip_name_type }),
    ...(data.locality_name_type === undefined ? {} : { cityLabel: data.locality_name_type }),
    ...(regions === null
      ? {}
      : {
          regionLabel: data.state_name_type ?? defaults.state_name_type,
          ...(regions.printCode ? { printRegionCode: true } : {}),
          regions: regions.entries.join('|'),
        }),
  };
}

/** The TypeScript of the data, read from the source, and how many countries it has. */
export async function addressData(read: Read): Promise<{ file: string; countries: number }> {
  const defaults = await read('/ZZ');
  const rows = new Map<string, object>();
  const waiting = [...list((await read('')).countries)];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let code = waiting.shift(); code !== undefined; code = waiting.shift()) {
        rows.set(code, rowOf(code, await read(`/${code}`), defaults));
      }
    }),
  );
  const data = Object.fromEntries([...rows].toSorted(([a], [b]) => (a < b ? -1 : 1)));
  const file = `// Generated by pnpm gen:address-data; never edited by hand. How addresses are written in each
// country: data of Google's libaddressinput (https://github.com/google/libaddressinput), licensed
// under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), reduced to what forms need.
import type { CountryRow } from './country-row.ts';

export const COUNTRY_ROWS: Readonly<Record<string, CountryRow>> = ${JSON.stringify(data, null, 2)};
`;
  return { file, countries: rows.size };
}

import { describe, expect, it } from 'vitest';

import { COUNTRY_ROWS } from './country-data.ts';
import {
  addressCountries,
  addressFormat,
  addressIssues,
  addressLines,
  findRegion,
  isAddressCountry,
  normalizeAddress,
  type PostalAddress,
  regionName,
  regionOptions,
} from './index.ts';

const address = (countryCode: string, parts: Partial<PostalAddress> = {}): PostalAddress => ({
  address1: '1 High Street',
  address2: '',
  city: 'Town',
  regionCode: '',
  postalCode: '',
  countryCode,
  ...parts,
});
const fieldsOf = (countryCode: string) =>
  addressFormat(countryCode).fields.map(({ name, required }) => (required ? `${name}*` : name));
const codes = (given: PostalAddress) =>
  addressIssues(given).map(({ path, code }) => `${path}:${code}`);

describe('the format of a country’s addresses (CHK-003)', () => {
  it.each([
    ['US', ['address1*', 'address2', 'city*', 'regionCode*', 'postalCode*']],
    ['DE', ['address1*', 'address2', 'postalCode*', 'city*']],
    ['GB', ['address1*', 'address2', 'city*', 'postalCode*']],
    ['JP', ['postalCode*', 'regionCode*', 'address1*', 'address2']],
    ['IR', ['regionCode', 'city*', 'address1*', 'address2', 'postalCode']],
    ['AE', ['address1*', 'address2', 'regionCode*']],
    ['LV', ['address1*', 'address2', 'city*', 'postalCode*']],
  ])('of %s asks for its fields in its order', (country, fields) => {
    expect(fieldsOf(country)).toEqual(fields);
  });

  it('names the fields as the country does', () => {
    expect(addressFormat('US')).toMatchObject({ regionLabel: 'state', postalLabel: 'zip' });
    expect(addressFormat('IE')).toMatchObject({ regionLabel: 'county', postalLabel: 'eircode' });
    expect(addressFormat('GB')).toMatchObject({ cityLabel: 'post_town', postalLabel: 'postal' });
    expect(addressFormat('DE')).toMatchObject({ cityLabel: 'city', postalExample: '26133' });
  });

  it('lists regions by their ISO 3166-2 code, in both scripts', () => {
    const regions = (country: string) => addressFormat(country).regions;
    expect(regions('US')).toContainEqual({
      code: 'CA',
      name: 'California',
      latinName: 'California',
    });
    expect(regions('JP')).toContainEqual({ code: '13', name: '東京都', latinName: 'Tokyo' });
    expect(regions('ES')).toContainEqual({ code: 'M', name: 'Madrid', latinName: 'Madrid' });
    expect(regions('DE')).toEqual([]);
  });

  it('is a plain one for a code that is no country', () => {
    expect(isAddressCountry('ZZ')).toBe(false);
    expect(isAddressCountry('constructor')).toBe(false);
    expect(isAddressCountry('DE')).toBe(true);
    expect(fieldsOf('ZZ')).toEqual(['address1*', 'address2', 'city*']);
  });

  it('holds for every country: a street, examples that match, regions named once', () => {
    expect(addressCountries().length).toBeGreaterThan(240);
    for (const country of addressCountries()) {
      const format = addressFormat(country);
      expect(
        format.fields.map(({ name }) => name),
        country,
      ).toContain('address1');
      if (format.postalExample !== null) {
        const example = address(country, { postalCode: format.postalExample });
        expect(codes(example), country).not.toContain('postalCode:invalid_postal_code');
      }
      const regionCodes = format.regions.map(({ code }) => code);
      expect(new Set(regionCodes).size, country).toBe(regionCodes.length);
      expect(regionCodes.length > 0, country).toBe(
        format.fields.some(({ name }) => name === 'regionCode'),
      );
      for (const { code, name, latinName } of format.regions) {
        expect(
          [code, name, latinName].every((part) => part !== ''),
          `${country} ${code}`,
        ).toBe(true);
      }
    }
  });

  it('has patterns no input can make slow: nothing in them repeats without a bound', () => {
    for (const [country, { postalCode }] of Object.entries(COUNTRY_ROWS)) {
      expect(postalCode ?? '', country).not.toMatch(/[*+]|\{\d+,\}/);
    }
  });
});

describe('checking an address', () => {
  it('accepts complete ones', () => {
    const good = [
      address('US', { regionCode: 'CA', postalCode: '95014-1234' }),
      address('DE', { postalCode: '10115' }),
      address('GB', { postalCode: 'SW1A 1AA' }),
      address('IR'),
      address('HK', { city: '', regionCode: 'KOWLOON' }),
    ];
    for (const one of good) expect(codes(one), one.countryCode).toEqual([]);
  });

  it('names every field that is missing or wrong, in the country’s order', () => {
    expect(codes(address('US', { address1: ' ', city: '' }))).toEqual([
      'address1:required',
      'city:required',
      'regionCode:required',
      'postalCode:required',
    ]);
    expect(codes(address('US', { regionCode: 'XX', postalCode: '9501' }))).toEqual([
      'regionCode:unknown_region',
      'postalCode:invalid_postal_code',
    ]);
    expect(addressIssues(address('DE', { postalCode: '1' }))[0]?.message).toContain('26133');
  });

  it('checks an optional field only when it is filled in', () => {
    expect(codes(address('IR', { postalCode: '1' }))).toEqual(['postalCode:invalid_postal_code']);
    expect(codes(address('IR', { regionCode: 'Atlantis' }))).toEqual(['regionCode:unknown_region']);
  });

  it('refuses a country that does not exist, and checks nothing else', () => {
    expect(codes(address('ZZ', { address1: '' }))).toEqual(['countryCode:unknown_country']);
  });
});

describe('bringing an address into its country’s form', () => {
  it('trims, writes postal codes in capitals, and finds a region by any of its names', () => {
    expect(
      normalizeAddress(address('CA', { regionCode: ' ontario', postalCode: ' k1a 0b1 ' })),
    ).toMatchObject({ regionCode: 'ON', postalCode: 'K1A 0B1' });
    expect(findRegion('JP', 'tokyo')?.code).toBe('13');
    expect(findRegion('JP', '東京都')?.code).toBe('13');
    expect(findRegion('ES', 'malaga')?.code).toBe('MA');
    expect(findRegion('US', '')).toBeNull();
  });

  it('keeps an unknown region, for the check to refuse', () => {
    expect(normalizeAddress(address('US', { regionCode: 'Atlantis' })).regionCode).toBe('Atlantis');
  });

  it('drops a region where the country has none, and leaves other properties alone', () => {
    const given = { ...address('DE', { regionCode: 'Berlin' }), phone: '030' };
    expect(normalizeAddress(given)).toEqual({ ...given, regionCode: '' });
  });
});

describe('writing an address (I18N-002)', () => {
  const who = { name: 'Ada Byron', company: '' };

  it('follows the country’s order, without empty lines or loose punctuation', () => {
    expect(
      addressLines(
        { ...who, ...address('US', { city: 'Cupertino', regionCode: 'CA', postalCode: '95014' }) },
        'en',
      ),
    ).toEqual(['Ada Byron', '1 High Street', 'Cupertino, CA 95014']);
    expect(
      addressLines(
        {
          name: 'Ada',
          company: 'Lamps',
          ...address('DE', { address2: '2. OG', postalCode: '10115' }),
        },
        'en',
      ),
    ).toEqual(['Ada', 'Lamps', '1 High Street', '2. OG', '10115 Town']);
    expect(addressLines(address('US', { city: '', regionCode: 'CA' }), 'en')).toEqual([
      '1 High Street',
      'CA',
    ]);
  });

  it('writes a region’s name for the reader’s language, and in that order', () => {
    const tokyo = address('JP', { city: '', regionCode: '13', postalCode: '154-0023' });
    expect(addressLines(tokyo, 'ja-JP')).toEqual(['〒154-0023', '東京都', '1 High Street']);
    expect(addressLines(tokyo, 'en')).toEqual(['1 High Street, Tokyo', '154-0023']);
    expect(regionName('JP', '13', 'ja')).toBe('東京都');
    expect(regionName('JP', '13', 'de')).toBe('Tokyo');
    expect(regionName('US', 'Atlantis', 'en')).toBe('Atlantis');
    expect(regionOptions('JP', 'en')[0]).toEqual({ value: '23', label: 'Aichi' });
    expect(regionOptions('JP', 'ja').map(({ label }) => label)).toContain('愛知県');
    expect(regionOptions('DE', 'en')).toEqual([]);
  });

  it('loses nothing a country’s format has no place for', () => {
    expect(addressLines(address('AE', { regionCode: 'DU', postalCode: '999' }), 'en')).toEqual([
      '1 High Street',
      'Dubai',
      'Town 999',
    ]);
  });
});

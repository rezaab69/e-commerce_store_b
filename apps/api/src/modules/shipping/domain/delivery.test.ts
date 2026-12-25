import type { Uuid } from '@sb/core';
import { DELIVERY_OPTIONS_MAX as CONTRACT_MAX } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  DELIVERY_OPTIONS_MAX,
  type DeliveryOption,
  normalizeOption,
  optionApplies,
  optionIssues,
} from './delivery.ts';

const DELIVERY: DeliveryOption = {
  id: '0193a9c4-1a2b-7c3d-8e4f-000000000001' as Uuid,
  kind: 'local_delivery',
  name: 'Courier',
  amount: 500,
  instructions: '',
  countryCode: 'IR',
  regionCode: '',
  cities: [],
  postalPrefixes: [],
  minOrderAmount: 0,
  isActive: true,
};
const PICKUP: DeliveryOption = { ...DELIVERY, kind: 'pickup', countryCode: '' };
const TEHRAN = {
  countryCode: 'IR',
  regionCode: 'IR-23',
  city: 'Tehran',
  postalCode: '19948-34581',
};

describe('optionApplies', () => {
  it('offers a pickup everywhere, while it is active and the order is large enough', () => {
    const elsewhere = { countryCode: 'FR', regionCode: '' };
    expect(optionApplies(PICKUP, elsewhere, 0)).toBe(true);
    expect(optionApplies({ ...PICKUP, isActive: false }, elsewhere, 0)).toBe(false);
    expect(optionApplies({ ...PICKUP, minOrderAmount: 100 }, elsewhere, 99)).toBe(false);
    expect(optionApplies({ ...PICKUP, minOrderAmount: 100 }, elsewhere, 100)).toBe(true);
  });

  it.each([
    ['the country', {}, true],
    ['another country', { countryCode: 'TR' }, false],
    ['its region', { regionCode: 'IR-23' }, true],
    ['another region', { regionCode: 'IR-14' }, false],
    ['its city, however it is written', { cities: ['Karaj', ' TEHRĀN'] }, true],
    ['other cities', { cities: ['Karaj'] }, false],
    ['its postal code', { postalPrefixes: ['۱۹۹'] }, true],
    ['other postal codes', { postalPrefixes: ['14', '15'] }, false],
    ['the city but not the postal code', { cities: ['Tehran'], postalPrefixes: ['14'] }, false],
  ])('decides a delivery by its area: %s', (_name, area, offered) => {
    expect(optionApplies({ ...DELIVERY, ...area }, TEHRAN, 0)).toBe(offered);
  });

  it('does not offer a delivery to cities when the city is not known', () => {
    const place = { countryCode: 'IR', regionCode: '' };
    expect(optionApplies({ ...DELIVERY, cities: ['Tehran'] }, place, 0)).toBe(false);
  });
});

describe('options', () => {
  it('leave a pickup without an area, and name each city once', () => {
    expect(normalizeOption({ ...PICKUP, countryCode: 'IR', cities: ['Tehran'] })).toEqual(PICKUP);
    expect(
      normalizeOption({
        ...DELIVERY,
        cities: ['Tehran', 'tehran', 'Karaj'],
        postalPrefixes: ['1 9', '19'],
      }),
    ).toMatchObject({ cities: ['tehran', 'Karaj'], postalPrefixes: ['19'] });
  });

  it('refuse a delivery without a country, or to a region it does not have', () => {
    expect(optionIssues(PICKUP)).toEqual([]);
    expect(optionIssues(DELIVERY)).toEqual([]);
    expect(optionIssues({ ...DELIVERY, countryCode: '' })).toMatchObject([
      { path: 'countryCode', code: 'unknown_country' },
    ]);
    expect(optionIssues({ ...DELIVERY, regionCode: 'XX' })).toMatchObject([
      { path: 'regionCode', code: 'unknown_region' },
    ]);
  });

  it('share their limit with the contract', () => {
    expect(DELIVERY_OPTIONS_MAX).toBe(CONTRACT_MAX);
  });
});

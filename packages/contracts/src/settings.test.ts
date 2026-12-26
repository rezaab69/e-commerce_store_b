import { describe, expect, it } from 'vitest';

import { requiresIfMatch } from './route.ts';
import { ROUTE_CONTRACTS } from './routes.ts';
import {
  GeneralSettings,
  SETTINGS_ROUTES,
  UpdateGeneralSettingsRequest,
  WEIGHT_UNITS,
  WEIGHT_UNITS_BY_SYSTEM,
} from './settings.ts';

const SETTINGS = {
  name: 'Northwind Lamps',
  timezone: 'Europe/Berlin',
  contactEmail: '',
  legalName: '',
  address: { line1: '', line2: '', city: '', region: '', postalCode: '' },
  unitSystem: 'metric',
  weightUnit: 'kg',
  orderNumberPrefix: '#',
  orderNumberSuffix: '',
  version: 1,
} as const;

describe('the settings routes', () => {
  it('read and change each group as a versioned resource, registered', () => {
    expect(
      SETTINGS_ROUTES.map(({ method, path, permission }) => [method, path, permission]),
    ).toEqual([
      ['GET', '/admin/v1/stores/{storeId}/settings/general', 'settings:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/settings/general', 'settings:write'],
      ['GET', '/admin/v1/stores/{storeId}/settings/customer-accounts', 'settings:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/settings/customer-accounts', 'settings:write'],
      ['GET', '/admin/v1/stores/{storeId}/settings/checkout', 'settings:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/settings/checkout', 'settings:write'],
      ['GET', '/admin/v1/stores/{storeId}/settings/storefront', 'settings:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/settings/storefront', 'settings:write'],
      ['GET', '/admin/v1/stores/{storeId}/settings/notifications', 'settings:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/settings/notifications', 'settings:write'],
      ['GET', '/admin/v1/stores/{storeId}/settings/taxes', 'settings:read'],
      ['PATCH', '/admin/v1/stores/{storeId}/settings/taxes', 'settings:write'],
    ]);
    expect(new Set(SETTINGS_ROUTES.map((route) => route.versioned))).toEqual(new Set([true]));
    expect(SETTINGS_ROUTES.map(requiresIfMatch)).toEqual([
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
      false,
      true,
    ]);
    expect(ROUTE_CONTRACTS).toEqual(expect.arrayContaining([...SETTINGS_ROUTES]));
  });
});

describe('GeneralSettings', () => {
  it('takes an empty string for every optional text, and trims text', () => {
    expect(GeneralSettings.parse(SETTINGS)).toEqual(SETTINGS);
    expect(
      UpdateGeneralSettingsRequest.parse({ legalName: '  Northwind GmbH ', name: ' Lamps ' }),
    ).toEqual({ legalName: 'Northwind GmbH', name: 'Lamps' });
  });

  it('takes a contact email only when it is an address', () => {
    expect(
      UpdateGeneralSettingsRequest.safeParse({ contactEmail: 'shop@example.com' }).success,
    ).toBe(true);
    expect(UpdateGeneralSettingsRequest.safeParse({ contactEmail: 'shop' }).success).toBe(false);
  });

  it('needs a name', () => {
    expect(UpdateGeneralSettingsRequest.safeParse({ name: '   ' }).success).toBe(false);
  });

  it('keeps order-number affixes short and without spaces', () => {
    expect(UpdateGeneralSettingsRequest.safeParse({ orderNumberPrefix: 'NW-' }).success).toBe(true);
    expect(UpdateGeneralSettingsRequest.safeParse({ orderNumberPrefix: 'N W' }).success).toBe(
      false,
    );
    expect(
      UpdateGeneralSettingsRequest.safeParse({ orderNumberSuffix: 'x'.repeat(11) }).success,
    ).toBe(false);
  });

  it('gives every weight unit to exactly one unit system', () => {
    expect(Object.values(WEIGHT_UNITS_BY_SYSTEM).flat().toSorted()).toEqual(
      [...WEIGHT_UNITS].toSorted(),
    );
  });
});

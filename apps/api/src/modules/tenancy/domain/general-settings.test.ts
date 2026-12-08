import { describe, expect, it } from 'vitest';

import {
  EMPTY_ADDRESS,
  generalSettingsIssues,
  readGeneralDocument,
  unitSystemOf,
} from './general-settings.ts';

describe('the general settings document (TEN-005)', () => {
  it('defaults every part a new store has not set, in the unit system of its weight unit', () => {
    expect(readGeneralDocument({}, 'kg')).toEqual({
      contactEmail: '',
      legalName: '',
      address: EMPTY_ADDRESS,
      unitSystem: 'metric',
    });
    expect(readGeneralDocument(null, 'lb').unitSystem).toBe('imperial');
  });

  it('reads what is stored, and ignores malformed parts', () => {
    const stored = {
      contactEmail: 'shop@example.com',
      legalName: 7,
      address: { line1: 'Hauptstraße 1', city: 'Berlin', postalCode: null },
      unitSystem: 'imperial',
      later: { kept: true },
    };
    expect(readGeneralDocument(stored, 'kg')).toEqual({
      contactEmail: 'shop@example.com',
      legalName: '',
      address: { ...EMPTY_ADDRESS, line1: 'Hauptstraße 1', city: 'Berlin' },
      unitSystem: 'imperial',
    });
    expect(readGeneralDocument({ address: 'x', unitSystem: 'cubits' }, 'oz')).toMatchObject({
      address: EMPTY_ADDRESS,
      unitSystem: 'imperial',
    });
  });

  it('puts each weight unit in its system', () => {
    expect(['kg', 'g'].map((unit) => unitSystemOf(unit as 'kg' | 'g'))).toEqual([
      'metric',
      'metric',
    ]);
    expect(['lb', 'oz'].map((unit) => unitSystemOf(unit as 'lb' | 'oz'))).toEqual([
      'imperial',
      'imperial',
    ]);
  });

  it('refuses a weight unit of the other system', () => {
    expect(generalSettingsIssues({ unitSystem: 'metric', weightUnit: 'g' })).toEqual([]);
    expect(generalSettingsIssues({ unitSystem: 'imperial', weightUnit: 'oz' })).toEqual([]);
    expect(generalSettingsIssues({ unitSystem: 'metric', weightUnit: 'lb' })).toMatchObject([
      { path: 'weightUnit', code: 'weight_unit_mismatch', message: /kilograms or grams/ },
    ]);
    expect(generalSettingsIssues({ unitSystem: 'imperial', weightUnit: 'kg' })).toMatchObject([
      { path: 'weightUnit', code: 'weight_unit_mismatch', message: /pounds or ounces/ },
    ]);
  });
});

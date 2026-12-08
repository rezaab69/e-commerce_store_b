// The general settings of a store (TEN-005). The typed columns of `store_settings` hold what
// calculations use (the weight unit, the order-number format); the rest is the `general`
// document, read here with a default for every part a store has not set yet.
import type { FieldIssue } from '@sb/core';

/** The same lists as the contract's (`@sb/contracts` settings); the controller test checks it. */
export const UNIT_SYSTEMS = ['metric', 'imperial'] as const;

export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export const WEIGHT_UNITS = ['kg', 'g', 'lb', 'oz'] as const;

export type WeightUnit = (typeof WEIGHT_UNITS)[number];

/** The weight units of each unit system; the first is the system's default. */
export const WEIGHT_UNITS_BY_SYSTEM: Readonly<Record<UnitSystem, readonly WeightUnit[]>> = {
  metric: ['kg', 'g'],
  imperial: ['lb', 'oz'],
};

export interface BusinessAddress {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly region: string;
  readonly postalCode: string;
}

/** What the `general` document of `store_settings` holds. */
export interface GeneralDocument {
  readonly contactEmail: string;
  readonly legalName: string;
  readonly address: BusinessAddress;
  readonly unitSystem: UnitSystem;
}

export const EMPTY_ADDRESS: BusinessAddress = Object.freeze({
  line1: '',
  line2: '',
  city: '',
  region: '',
  postalCode: '',
});

/** The unit system a weight unit belongs to. */
export function unitSystemOf(weightUnit: WeightUnit): UnitSystem {
  return WEIGHT_UNITS_BY_SYSTEM.imperial.includes(weightUnit) ? 'imperial' : 'metric';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isUnitSystem(value: unknown): value is UnitSystem {
  return UNIT_SYSTEMS.some((system) => system === value);
}

/**
 * The `general` document as stored, with defaults for what is missing or malformed: empty text,
 * and the unit system of the store's weight unit, which provisioning chose from its country.
 */
export function readGeneralDocument(stored: unknown, weightUnit: WeightUnit): GeneralDocument {
  const document: Readonly<Record<string, unknown>> =
    typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  const address: Readonly<Record<string, unknown>> =
    typeof document.address === 'object' && document.address !== null
      ? (document.address as Record<string, unknown>)
      : {};
  return {
    contactEmail: text(document.contactEmail),
    legalName: text(document.legalName),
    address: {
      line1: text(address.line1),
      line2: text(address.line2),
      city: text(address.city),
      region: text(address.region),
      postalCode: text(address.postalCode),
    },
    unitSystem: isUnitSystem(document.unitSystem) ? document.unitSystem : unitSystemOf(weightUnit),
  };
}

/** A store weighs in its own unit system: `kg` or `g` when metric, `lb` or `oz` when imperial. */
export function generalSettingsIssues(settings: {
  readonly unitSystem: UnitSystem;
  readonly weightUnit: WeightUnit;
}): readonly FieldIssue[] {
  if (WEIGHT_UNITS_BY_SYSTEM[settings.unitSystem].includes(settings.weightUnit)) return [];
  return [
    {
      path: 'weightUnit',
      code: 'weight_unit_mismatch',
      message:
        settings.unitSystem === 'metric'
          ? 'Choose kilograms or grams for the metric system.'
          : 'Choose pounds or ounces for the imperial system.',
    },
  ];
}

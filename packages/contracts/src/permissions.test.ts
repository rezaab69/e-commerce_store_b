import { describe, expect, it } from 'vitest';

import {
  isPermission,
  PERMISSIONS,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  type RoleDefinition,
  withPrerequisites,
} from './permissions.ts';

const roles: readonly RoleDefinition[] = ROLE_KEYS.map((key) => ROLE_DEFINITIONS[key]);

describe('the permission catalog (API design §5)', () => {
  it('holds resource:action strings, each once', () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
    for (const permission of PERMISSIONS) expect(permission).toMatch(/^[a-z]+:[a-z_]+$/);
  });

  it('tells its permissions from other strings', () => {
    expect(isPermission('orders:refund')).toBe(true);
    expect(isPermission('orders:sell')).toBe(false);
    expect(isPermission('account')).toBe(false);
  });
});

describe('what a permission is no use without', () => {
  it('is opening the store, and seeing what one may change', () => {
    expect(withPrerequisites([])).toEqual(['store:read']);
    const held = withPrerequisites(['orders:refund']);
    expect([...held].sort()).toEqual(['orders:read', 'orders:refund', 'store:read']);
    // In the catalog's order, each once.
    expect(held).toEqual(PERMISSIONS.filter((permission) => held.includes(permission)));
  });
});

describe('the system roles and staff presets', () => {
  it('defines Owner, Admin and the five presets, keyed by their keys', () => {
    expect(roles.map(({ key, kind }) => `${kind}:${key}`)).toEqual([
      'system:owner',
      'system:admin',
      'preset:catalog_manager',
      'preset:order_fulfiller',
      'preset:marketer',
      'preset:designer',
      'preset:analyst',
    ]);
    for (const key of ROLE_KEYS) expect(ROLE_DEFINITIONS[key].key).toBe(key);
  });

  it('gives the Owner everything', () => {
    expect(ROLE_DEFINITIONS.owner.permissions).toEqual(PERMISSIONS);
  });

  it('gives the Admin everything except ownership transfer and store closure', () => {
    const withheld = PERMISSIONS.filter(
      (permission) => !ROLE_DEFINITIONS.admin.permissions.includes(permission),
    );

    expect(withheld).toEqual(['store:transfer', 'store:close']);
  });

  it('lets every role open the store, and no preset manage staff, billing or the store', () => {
    for (const { permissions } of roles) expect(permissions).toContain('store:read');
    for (const { kind, permissions } of roles.filter((role) => role.kind === 'preset')) {
      expect(kind).toBe('preset');
      expect(permissions).not.toContain('staff:manage');
      expect(permissions).not.toContain('billing:manage');
      expect(permissions).not.toContain('store:manage');
      expect(permissions).not.toContain('payments:manage');
    }
  });

  it('keeps the analyst read-only', () => {
    for (const permission of ROLE_DEFINITIONS.analyst.permissions) {
      expect(permission).toMatch(/:read$/);
    }
  });

  it('lists permissions in catalog order, without duplicates', () => {
    for (const { permissions } of roles) {
      expect(permissions).toEqual(PERMISSIONS.filter((p) => permissions.includes(p)));
    }
  });
});

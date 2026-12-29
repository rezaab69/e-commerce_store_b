// The permission catalog and the roles built from it (API design §5; IDN-005). A permission is a
// `resource:action` string. Every route of the Admin API declares the one it requires, and the
// server refuses a caller whose role in the store lacks it: the default is deny.

/** Every permission a role can grant, by resource. */
export const PERMISSIONS = [
  'store:read',
  'store:manage',
  'store:transfer',
  'store:close',
  'staff:manage',
  'billing:manage',
  'products:read',
  'products:write',
  'products:delete',
  'collections:read',
  'collections:write',
  'collections:delete',
  'inventory:read',
  'inventory:write',
  'media:read',
  'media:write',
  'orders:read',
  'orders:write',
  'orders:fulfill',
  'orders:refund',
  'orders:export',
  'customers:read',
  'customers:write',
  'customers:export',
  'customers:erase',
  'discounts:read',
  'discounts:write',
  'content:read',
  'content:write',
  'themes:read',
  'themes:write',
  'themes:publish',
  'domains:manage',
  'settings:read',
  'settings:write',
  'payments:manage',
  'analytics:read',
  'audit:read',
  'apps:manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const PERMISSION_SET: ReadonlySet<string> = new Set(PERMISSIONS);

export function isPermission(value: string): value is Permission {
  return PERMISSION_SET.has(value);
}

/**
 * What a route of the Admin API outside every store declares instead of a permission: it acts on
 * the caller's own account and organizations, and its use case checks the caller's role in the
 * organization. A route of a store always declares a permission of the catalog.
 */
export const ACCOUNT_PERMISSION = 'account';

export type RoutePermission = Permission | typeof ACCOUNT_PERMISSION;

/**
 * What only a person may do, so that no API token can be given it (ADR-026): run the store itself,
 * its people, its plan, its payment credentials, its addresses and the tokens. Whoever finds a
 * token must not be able to take the store over or to make themselves another.
 */
const PERSON_ONLY_PERMISSIONS = [
  'store:manage',
  'store:transfer',
  'store:close',
  'staff:manage',
  'billing:manage',
  'domains:manage',
  'payments:manage',
  'customers:erase',
  'apps:manage',
] as const satisfies readonly Permission[];

export type ApiTokenPermission = Exclude<Permission, (typeof PERSON_ONLY_PERMISSIONS)[number]>;

export function isApiTokenPermission(value: string): value is ApiTokenPermission {
  return isPermission(value) && !PERSON_ONLY_PERMISSIONS.some((permission) => permission === value);
}

/** What an API token can be given, in the catalog's order. */
export const API_TOKEN_PERMISSIONS: readonly ApiTokenPermission[] =
  PERMISSIONS.filter(isApiTokenPermission);

/** The two permissions only an owner holds: ownership transfer and store closure. */
const OWNER_ONLY: readonly Permission[] = ['store:transfer', 'store:close'];

export const ROLE_KEYS = [
  'owner',
  'admin',
  'catalog_manager',
  'order_fulfiller',
  'marketer',
  'designer',
  'analyst',
] as const;

export type RoleKey = (typeof ROLE_KEYS)[number];

/** What a store's own role can hold (IDN-012): everything but what makes an owner. */
export const CUSTOM_ROLE_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter(
  (permission) => !OWNER_ONLY.includes(permission),
);

/**
 * The permissions with what they are no use without: opening the store, and seeing what one may
 * change. In the catalog's order.
 */
export function withPrerequisites(permissions: readonly Permission[]): readonly Permission[] {
  const held = new Set<string>(['store:read', ...permissions]);
  for (const permission of permissions) held.add(`${permission.split(':')[0] ?? ''}:read`);
  return PERMISSIONS.filter((permission) => held.has(permission));
}

/** `system`: Owner and Admin; `preset`: the staff presets; `custom`: a store's own roles. */
export const ROLE_KINDS = ['system', 'preset', 'custom'] as const;

export type RoleKind = (typeof ROLE_KINDS)[number];

export interface RoleDefinition {
  readonly key: RoleKey;
  readonly name: string;
  readonly kind: Exclude<RoleKind, 'custom'>;
  readonly permissions: readonly Permission[];
}

const READ_ONLY: readonly Permission[] = [
  'store:read',
  'products:read',
  'collections:read',
  'inventory:read',
  'media:read',
  'orders:read',
  'customers:read',
  'discounts:read',
  'content:read',
  'themes:read',
  'settings:read',
  'analytics:read',
];

function role(
  key: RoleKey,
  name: string,
  kind: RoleDefinition['kind'],
  permissions: readonly Permission[],
): RoleDefinition {
  // Catalog order, without duplicates, so the definitions compare equal to the seeded rows.
  const granted = PERMISSIONS.filter((permission) => permissions.includes(permission));
  return Object.freeze({ key, name, kind, permissions: Object.freeze(granted) });
}

/**
 * The system roles and staff presets (API design §5), every store's from the start. The migration
 * that seeds `platform.roles` writes these, and a test keeps the two equal.
 */
export const ROLE_DEFINITIONS: Readonly<Record<RoleKey, RoleDefinition>> = Object.freeze({
  owner: role('owner', 'Owner', 'system', PERMISSIONS),
  admin: role(
    'admin',
    'Admin',
    'system',
    PERMISSIONS.filter((permission) => !OWNER_ONLY.includes(permission)),
  ),
  catalog_manager: role('catalog_manager', 'Catalog manager', 'preset', [
    'store:read',
    'products:read',
    'products:write',
    'products:delete',
    'collections:read',
    'collections:write',
    'collections:delete',
    'inventory:read',
    'inventory:write',
    'media:read',
    'media:write',
  ]),
  order_fulfiller: role('order_fulfiller', 'Order fulfiller', 'preset', [
    'store:read',
    'products:read',
    'inventory:read',
    'orders:read',
    'orders:write',
    'orders:fulfill',
    'customers:read',
  ]),
  marketer: role('marketer', 'Marketer', 'preset', [
    'store:read',
    'products:read',
    'collections:read',
    'media:read',
    'customers:read',
    'discounts:read',
    'discounts:write',
    'content:read',
    'content:write',
    'analytics:read',
  ]),
  designer: role('designer', 'Designer', 'preset', [
    'store:read',
    'products:read',
    'collections:read',
    'media:read',
    'media:write',
    'content:read',
    'content:write',
    'themes:read',
    'themes:write',
    'themes:publish',
  ]),
  analyst: role('analyst', 'Analyst (read-only)', 'preset', READ_ONLY),
});

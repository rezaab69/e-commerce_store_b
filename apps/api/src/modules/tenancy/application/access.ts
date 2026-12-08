// What a user may do in a store (API design §5; P1-WP4): the union of the permissions of their
// two roles, the one their organization role gives and the one they hold as a member of the
// store. Shown and checked in the catalog's order, and only permissions the catalog knows.
import { isPermission, type Permission, PERMISSIONS } from '@sb/contracts';

import { entersStore, highestRole, roleFromOrganization } from '../domain/staff.ts';
import type { OrganizationRole, RoleRecord } from './ports.ts';

export interface EffectiveAccess {
  /** The highest of the user's roles, which the admin shows. */
  readonly role: RoleRecord;
  readonly permissions: readonly Permission[];
}

/**
 * The user's access to a store, or `null` when they cannot enter it. `sharedRoles` are the system
 * roles and presets, among which the one the organization role gives is found.
 */
export function effectiveAccess(
  organizationRole: OrganizationRole | null,
  storeRole: RoleRecord | null,
  sharedRoles: readonly RoleRecord[],
): EffectiveAccess | null {
  if (!entersStore(organizationRole, storeRole !== null)) return null;
  const organizationKey = roleFromOrganization(organizationRole);
  const fromOrganization =
    organizationKey === null
      ? undefined
      : sharedRoles.find((role) => role.storeId === null && role.key === organizationKey);
  const roles = [fromOrganization, storeRole].filter(
    (role): role is RoleRecord => role !== undefined && role !== null,
  );
  const [first, ...rest] = roles;
  if (first === undefined) return null;
  const granted = new Set(roles.flatMap((role) => role.permissions));
  return {
    role: highestRole([first, ...rest]),
    permissions: PERMISSIONS.filter((permission) => granted.has(permission)),
  };
}

/** A role's permissions that the catalog knows, in its order. */
export function permissionsOf(role: RoleRecord): readonly Permission[] {
  const granted = new Set(role.permissions.filter(isPermission));
  return PERMISSIONS.filter((permission) => granted.has(permission));
}

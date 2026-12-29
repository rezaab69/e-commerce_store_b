// The rules of store access and staff (API design §5; IDN-004, IDN-005; security §5.1).
//
// A user acts in a store with the union of two roles: the one their organization role gives in
// every store of the organization (owner → Owner, admin → Admin), and the one they hold as a
// member of the store (`store_members`). Ownership is guarded: giving or taking the Owner role
// needs the `store:transfer` permission, which only owners hold, and a store always keeps at
// least one member with the Owner role.

type OrganizationRole = 'owner' | 'admin' | 'member';

export const OWNER = 'owner';
const ADMIN = 'admin';

/** The permission that guards the Owner role: ownership transfer. */
const TRANSFER_PERMISSION = 'store:transfer';

/** Security §5.1: an invitation's link is valid for 7 days from when it was (re)sent. */
export const INVITATION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** Why a change to the staff is refused. */
export type StaffRefusal = 'transfer_required' | 'last_owner';

/** The system role an organization role gives in each of the organization's stores. */
export function roleFromOrganization(role: OrganizationRole | null): 'owner' | 'admin' | null {
  return role === 'owner' || role === 'admin' ? role : null;
}

/** Whether a user enters a store: through the organization's owners and admins, or as a member. */
export function entersStore(organizationRole: OrganizationRole | null, isMember: boolean): boolean {
  return isMember || roleFromOrganization(organizationRole) !== null;
}

/** `system` for Owner and Admin, `preset` for the staff presets, `custom` for a store's own. */
export function roleKind(role: {
  readonly key: string;
  readonly storeId: string | null;
}): 'system' | 'preset' | 'custom' {
  if (role.storeId !== null) return 'custom';
  return role.key === OWNER || role.key === ADMIN ? 'system' : 'preset';
}

/**
 * The first of `permissions` that the actor lacks (IDN-012): nobody gives, changes or takes away
 * more than they may do themselves, or whoever manages the staff could make themselves an admin.
 */
export function beyond(actor: ReadonlySet<string>, permissions: readonly string[]): string | null {
  return permissions.find((permission) => !actor.has(permission)) ?? null;
}

function rank(key: string): number {
  if (key === OWNER) return 2;
  return key === ADMIN ? 1 : 0;
}

/** The highest of a user's roles in a store: Owner, then Admin, then the first other. */
export function highestRole<R extends { readonly key: string }>(roles: readonly [R, ...R[]]): R {
  return roles.reduce((best, role) => (rank(role.key) > rank(best.key) ? role : best));
}

/** Whether `actor` may move a member from role `from` to role `to`, `owners` being the count. */
export function checkRoleChange(change: {
  readonly actor: ReadonlySet<string>;
  readonly from: string;
  readonly to: string;
  readonly owners: number;
}): StaffRefusal | null {
  const { actor, from, to, owners } = change;
  if (from === to) return null;
  if ((from === OWNER || to === OWNER) && !actor.has(TRANSFER_PERMISSION)) {
    return 'transfer_required';
  }
  return from === OWNER && owners <= 1 ? 'last_owner' : null;
}

/** Whether `actor` may remove a member whose role is `role`, `owners` being the count. */
export function checkRemoval(removal: {
  readonly actor: ReadonlySet<string>;
  readonly role: string;
  readonly owners: number;
}): StaffRefusal | null {
  const { actor, role, owners } = removal;
  if (role !== OWNER) return null;
  if (!actor.has(TRANSFER_PERMISSION)) return 'transfer_required';
  return owners <= 1 ? 'last_owner' : null;
}

/** Whether `actor` may invite someone with the role `role`. */
export function checkInvitationRole(
  actor: ReadonlySet<string>,
  role: string,
): 'transfer_required' | null {
  return role === OWNER && !actor.has(TRANSFER_PERMISSION) ? 'transfer_required' : null;
}

export function invitationExpiry(sentAt: Date): Date {
  return new Date(sentAt.getTime() + INVITATION_LIFETIME_MS);
}

export type InvitationState = 'pending' | 'expired' | 'accepted' | 'revoked';

export function invitationState(
  invitation: {
    readonly acceptedAt: Date | null;
    readonly revokedAt: Date | null;
    readonly expiresAt: Date;
  },
  now: Date,
): InvitationState {
  if (invitation.acceptedAt !== null) return 'accepted';
  if (invitation.revokedAt !== null) return 'revoked';
  return now.getTime() < invitation.expiresAt.getTime() ? 'pending' : 'expired';
}

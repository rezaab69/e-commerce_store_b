// Roles and members of a store (IDN-004, IDN-005; P1.4.4). These use cases run behind the tenant
// interceptor, which has checked `staff:manage`; what they check beyond it is ownership: the
// Owner role is given and taken only by someone who may transfer ownership, and a store always
// keeps an owner. The organization's members are listed to its owners and admins.
import {
  type AppError,
  appError,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { beyond, checkRemoval, checkRoleChange, type StaffRefusal } from '../domain/staff.ts';
import { permissionsOf } from './access.ts';
import { canManage, LIST_LIMIT, ORGANIZATION_NOT_FOUND } from './organizations.ts';
import type {
  AccountProfile,
  OrganizationMemberRecord,
  RoleRecord,
  StoreMemberRecord,
  TenancyDependencies,
} from './ports.ts';

/** Who changes the staff, and what their roles let them do in the store. */
export interface StaffActor {
  readonly userId: Uuid;
  readonly permissions: ReadonlySet<string>;
}

export type MemberView = StoreMemberRecord & { readonly name: string; readonly email: string };

export type OrganizationMemberView = OrganizationMemberRecord & {
  readonly name: string;
  readonly email: string;
};

const MEMBER_NOT_FOUND = notFoundError('Member');

export const UNKNOWN_ROLE = validationError([
  { path: 'roleId', code: 'unknown_role', message: 'The store has no such role.' },
]);

const REFUSALS: Readonly<Record<StaffRefusal, AppError>> = {
  transfer_required: appError('forbidden', 'Only an owner can give or take the Owner role.', {
    meta: { permission: 'store:transfer' },
  }),
  last_owner: appError('conflict', 'The store needs at least one owner.', {
    meta: { reason: 'last_owner' },
  }),
};

export function refusal(reason: StaffRefusal): AppError {
  return REFUSALS[reason];
}

/** Why the actor may not give, change or take away `permissions`; `null` when they may. */
export function beyondActor(actor: StaffActor, permissions: readonly string[]): AppError | null {
  const permission = beyond(actor.permissions, permissions);
  return permission === null
    ? null
    : appError('forbidden', 'You cannot give or take what you may not do yourself.', {
        meta: { permission },
      });
}

/** Adds each account's name and email; members whose account is gone are left out. */
function withProfiles<T extends { readonly userId: Uuid }>(
  rows: readonly T[],
  profiles: ReadonlyMap<Uuid, AccountProfile>,
): (T & { readonly name: string; readonly email: string })[] {
  return rows.flatMap((row) => {
    const profile = profiles.get(row.userId);
    return profile === undefined ? [] : [{ ...row, name: profile.name, email: profile.email }];
  });
}

export class ListRoles {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(storeId: Uuid): Promise<readonly RoleRecord[]> {
    return this.#deps.store.transaction(({ roles }) => roles.listAssignable(storeId));
  }
}

export class ListMembers {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(storeId: Uuid): Promise<readonly MemberView[]> {
    const members = await this.#deps.store.transaction(({ storeMembers }) =>
      storeMembers.list(storeId, LIST_LIMIT),
    );
    const profiles = await this.#deps.accounts.byIds(members.map(({ userId }) => userId));
    return withProfiles(members, profiles);
  }
}

export class ChangeMemberRole {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(
    actor: StaffActor,
    storeId: Uuid,
    userId: Uuid,
    roleId: Uuid,
  ): Promise<Result<MemberView, AppError>> {
    const changed = await this.#deps.store.transaction(
      async ({ roles, storeMembers }): Promise<Result<StoreMemberRecord, AppError>> => {
        await roles.lock(storeId);
        const member = await storeMembers.find(storeId, userId);
        if (member === null) return { ok: false, error: MEMBER_NOT_FOUND };
        const role = await roles.findAssignable(storeId, roleId);
        if (role === null) return { ok: false, error: UNKNOWN_ROLE };
        if (role.id === member.role.id) return ok(member);
        const owners = await storeMembers.lockOwners(storeId);
        const refused = checkRoleChange({
          actor: actor.permissions,
          from: member.role.key,
          to: role.key,
          owners,
        });
        if (refused !== null) return { ok: false, error: refusal(refused) };
        const over = beyondActor(actor, [...permissionsOf(member.role), ...permissionsOf(role)]);
        if (over !== null) return { ok: false, error: over };
        await storeMembers.setRole(storeId, userId, role.id);
        return ok({ ...member, role });
      },
    );
    if (!changed.ok) return changed;
    const [view] = withProfiles([changed.value], await this.#deps.accounts.byIds([userId]));
    return view === undefined ? { ok: false, error: MEMBER_NOT_FOUND } : ok(view);
  }
}

export class RemoveMember {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /**
   * Removes the member from the store. A member of the organization (role `member`) who is then
   * a member of none of its stores leaves the organization too.
   */
  execute(actor: StaffActor, storeId: Uuid, userId: Uuid): Promise<Result<void, AppError>> {
    return this.#deps.store.transaction(async ({ stores, members, storeMembers }) => {
      const member = await storeMembers.find(storeId, userId);
      const store = await stores.find(storeId);
      if (member === null || store === null) return { ok: false, error: MEMBER_NOT_FOUND };
      const owners = await storeMembers.lockOwners(storeId);
      const refused = checkRemoval({ actor: actor.permissions, role: member.role.key, owners });
      if (refused !== null) return { ok: false, error: refusal(refused) };
      const over = beyondActor(actor, permissionsOf(member.role));
      if (over !== null) return { ok: false, error: over };
      await storeMembers.remove(storeId, userId);
      const { organizationId } = store;
      if (
        (await members.roleOf(organizationId, userId)) === 'member' &&
        (await storeMembers.countInOrganization(organizationId, userId)) === 0
      ) {
        await members.remove(organizationId, userId);
      }
      return ok(undefined);
    });
  }
}

export class ListOrganizationMembers {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  /** For owners and admins of the organization; other members are refused, strangers 404. */
  async execute(
    userId: Uuid,
    organizationId: Uuid,
  ): Promise<Result<readonly OrganizationMemberView[], AppError>> {
    const listed = await this.#deps.store.transaction(
      async ({ members }): Promise<Result<readonly OrganizationMemberRecord[], AppError>> => {
        const role = await members.roleOf(organizationId, userId);
        if (role === null) return { ok: false, error: ORGANIZATION_NOT_FOUND };
        if (!canManage(role)) {
          return {
            ok: false,
            error: appError(
              'forbidden',
              'Only owners and admins of the organization can see its members.',
            ),
          };
        }
        return ok(await members.list(organizationId, LIST_LIMIT));
      },
    );
    if (!listed.ok) return listed;
    const profiles = await this.#deps.accounts.byIds(listed.value.map((row) => row.userId));
    return ok(withProfiles(listed.value, profiles));
  }
}

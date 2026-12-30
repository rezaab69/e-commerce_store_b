// A store's own roles, composed from the permission catalog (IDN-012; P8.7.1). Behind the tenant
// interceptor, which has checked `staff:manage`. Nobody puts into a role, or takes out of one, what
// they may not do themselves; the shared roles are nobody's to change.
import {
  CUSTOM_ROLE_PERMISSIONS,
  CUSTOM_ROLES_MAX,
  type Permission,
  withPrerequisites,
} from '@sb/contracts';
import {
  type AppError,
  appError,
  encodeTypeId,
  err,
  ID_PREFIXES,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import { permissionsOf } from './access.ts';
import type { RoleRecord, TenancyDependencies, TenancyRepositories } from './ports.ts';
import { beyondActor, type StaffActor } from './staff.ts';

type OwnRole = RoleRecord & { readonly storeId: Uuid };

const ROLE_NOT_FOUND = notFoundError('Role');

const NAME_TAKEN = validationError([
  { path: 'name', code: 'name_taken', message: 'The store has a role of this name.' },
]);

const ROLE_IN_USE = appError('conflict', 'Members or open invitations have this role.', {
  meta: { reason: 'role_in_use' },
});

const ROLE_LIMIT = appError(
  'conflict',
  `A store can have ${String(CUSTOM_ROLES_MAX)} roles of its own.`,
  { meta: { reason: 'role_limit' } },
);

const composed = (permissions: readonly Permission[]): readonly Permission[] =>
  withPrerequisites(permissions.filter((each) => CUSTOM_ROLE_PERMISSIONS.includes(each)));

const isOwn =
  (storeId: Uuid) =>
  (role: RoleRecord): role is OwnRole =>
    role.storeId === storeId;

const sameName = (a: string, b: string): boolean =>
  a.trim().toLocaleLowerCase('en') === b.trim().toLocaleLowerCase('en');

/** Whether no other role that the store sees, the shared ones among them, is called this. */
const isFree = (name: string, roles: readonly RoleRecord[], self?: Uuid): boolean =>
  !roles.some((role) => role.id !== self && sameName(role.name, name));

/** The store's own role, with every other change to its roles kept out until the end. */
async function ownRole(
  { roles }: TenancyRepositories,
  storeId: Uuid,
  roleId: Uuid,
): Promise<OwnRole | null> {
  await roles.lock(storeId);
  const role = await roles.findAssignable(storeId, roleId);
  return role !== null && isOwn(storeId)(role) ? role : null;
}

export class CreateRole {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  async execute(
    actor: StaffActor,
    storeId: Uuid,
    input: { readonly name: string; readonly permissions: readonly Permission[] },
  ): Promise<Result<RoleRecord, AppError>> {
    const { store, ids, clock } = this.#deps;
    const permissions = composed(input.permissions);
    const refused = beyondActor(actor, permissions);
    if (refused !== null) return err(refused);
    return store.transaction(async ({ roles }): Promise<Result<RoleRecord, AppError>> => {
      await roles.lock(storeId);
      const known = await roles.listAssignable(storeId);
      if (known.filter(isOwn(storeId)).length >= CUSTOM_ROLES_MAX) return err(ROLE_LIMIT);
      if (!isFree(input.name, known)) return err(NAME_TAKEN);
      const id = ids.next();
      const key = encodeTypeId(ID_PREFIXES.role, id);
      const role = { id, storeId, key, name: input.name, permissions };
      await roles.insert(role, clock.now());
      return ok(role);
    });
  }
}

export class UpdateRole {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(
    actor: StaffActor,
    storeId: Uuid,
    roleId: Uuid,
    changes: {
      readonly name?: string | undefined;
      readonly permissions?: readonly Permission[] | undefined;
    },
  ): Promise<Result<RoleRecord, AppError>> {
    const { store, clock } = this.#deps;
    return store.transaction(async (repositories): Promise<Result<RoleRecord, AppError>> => {
      const role = await ownRole(repositories, storeId, roleId);
      if (role === null) return err(ROLE_NOT_FOUND);
      const held = permissionsOf(role);
      const permissions = changes.permissions === undefined ? held : composed(changes.permissions);
      // What it had as well: a role above one's own is not one's to change.
      const refused = beyondActor(actor, [...held, ...permissions]);
      if (refused !== null) return err(refused);
      const name = changes.name ?? role.name;
      const { roles } = repositories;
      if (!isFree(name, await roles.listAssignable(storeId), role.id)) return err(NAME_TAKEN);
      const changed = { ...role, name, permissions };
      await roles.update(changed, clock.now());
      return ok(changed);
    });
  }
}

export class DeleteRole {
  readonly #deps: TenancyDependencies;

  constructor(deps: TenancyDependencies) {
    this.#deps = deps;
  }

  execute(actor: StaffActor, storeId: Uuid, roleId: Uuid): Promise<Result<RoleRecord, AppError>> {
    const { store, clock } = this.#deps;
    return store.transaction(async (repositories): Promise<Result<RoleRecord, AppError>> => {
      const role = await ownRole(repositories, storeId, roleId);
      if (role === null) return err(ROLE_NOT_FOUND);
      const refused = beyondActor(actor, permissionsOf(role));
      if (refused !== null) return err(refused);
      if (await repositories.roles.isInUse(storeId, roleId)) return err(ROLE_IN_USE);
      await repositories.roles.remove(storeId, roleId, clock.now());
      return ok(role);
    });
  }
}

// The people of a store who hold a permission, for modules that write to them, such as the email of
// a new order (NTF-001). Decided anew each time, with the rules that admit people to the store
// (`access.ts`): who left, or lost the permission, is not written to any more.
import type { Permission } from '@sb/contracts';
import type { Uuid } from '@sb/core';

import { effectiveAccess } from './access.ts';
import { LIST_LIMIT } from './organizations.ts';
import type { TenancyDependencies } from './ports.ts';

export interface StaffContact {
  readonly userId: Uuid;
  readonly email: string;
  readonly locale: string;
  readonly owner: boolean;
}

export class StoreStaff {
  readonly #deps: Pick<TenancyDependencies, 'store' | 'accounts'>;

  constructor(deps: Pick<TenancyDependencies, 'store' | 'accounts'>) {
    this.#deps = deps;
  }

  /** The oldest members first; accounts that are gone or off are left out. */
  async withPermission(storeId: Uuid, permission: Permission): Promise<readonly StaffContact[]> {
    const people = await this.#deps.store.transaction(
      async ({ stores, members, storeMembers, roles }) => {
        const store = await stores.find(storeId);
        if (store === null) return [];
        const shared = await roles.listShared();
        const organization = new Map(
          (await members.list(store.organizationId, LIST_LIMIT)).map((member) => [
            member.userId,
            member.role,
          ]),
        );
        const own = new Map(
          (await storeMembers.list(storeId, LIST_LIMIT)).map((member) => [
            member.userId,
            member.role,
          ]),
        );
        return [...new Set([...organization.keys(), ...own.keys()])].flatMap((userId) => {
          const access = effectiveAccess(
            organization.get(userId) ?? null,
            own.get(userId) ?? null,
            shared,
          );
          return access?.permissions.includes(permission) === true
            ? [{ userId, owner: access.role.key === 'owner' }]
            : [];
        });
      },
    );
    const accounts = await this.#deps.accounts.byIds(people.map(({ userId }) => userId));
    return people.flatMap(({ userId, owner }) => {
      const account = accounts.get(userId);
      return account?.active === true
        ? [{ userId, owner, email: account.email, locale: account.locale }]
        : [];
    });
  }
}

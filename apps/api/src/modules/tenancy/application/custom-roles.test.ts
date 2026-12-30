import { type Permission, ROLE_DEFINITIONS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { type TenancyTestbed, tenancyTestbed } from '../test-support/testbed.ts';
import type { RoleRecord } from './ports.ts';
import type { StaffActor } from './staff.ts';
import { createTenancyUseCases, type TenancyUseCases } from './use-cases.ts';

let bed: TenancyTestbed;
let useCases: TenancyUseCases;
let storeId: Uuid;
let organizationId: Uuid;

const actor = (...permissions: readonly string[]): StaffActor => ({
  userId: bed.deps.ids.next(),
  permissions: new Set(permissions),
});
const admin = () => actor(...ROLE_DEFINITIONS.admin.permissions);

beforeEach(async () => {
  bed = tenancyTestbed();
  useCases = createTenancyUseCases(bed.deps);
  const ada = bed.accounts.add('ada@example.com', 'Ada Lovelace');
  organizationId = bed.deps.ids.next();
  bed.store.organizations.set(organizationId, {
    id: organizationId,
    ownerUserId: ada,
    name: 'Lamps',
    billingEmail: 'ada@example.com',
    countryCode: 'DE',
    status: 'active',
    mfaRequired: false,
    createdAt: bed.clock.now(),
  });
  bed.store.members.push({
    organizationId,
    userId: ada,
    role: 'owner',
    joinedAt: bed.clock.now(),
  });
  const created = await useCases.createStore.execute(ada, organizationId, {
    name: 'Lamps',
    handle: 'lamps',
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
  });
  if (!created.ok) throw new Error('not created');
  storeId = created.value.id;
});

async function made(
  name: string,
  permissions: readonly Permission[],
  by = admin(),
): Promise<RoleRecord> {
  const role = await useCases.createRole.execute(by, storeId, { name, permissions });
  if (!role.ok) throw new Error(role.error.message);
  return role.value;
}

/** Adds somebody with the role to the store. */
function member(role: RoleRecord): Uuid {
  const userId = bed.accounts.add(`${bed.deps.ids.next()}@example.com`);
  const joinedAt = bed.clock.now();
  bed.store.members.push({ organizationId, userId, role: 'member', joinedAt });
  bed.store.storeMembers.push({ storeId, userId, roleId: role.id, joinedAt });
  return userId;
}

describe('a store’s own roles (IDN-012)', () => {
  it('hold what they were given and what that is no use without', async () => {
    const role = await made('Packer', ['orders:fulfill', 'staff:manage']);
    expect(role).toMatchObject({ storeId, name: 'Packer' });
    expect(role.permissions).toEqual([
      'store:read',
      'staff:manage',
      'orders:read',
      'orders:fulfill',
    ]);
    expect(await useCases.listRoles.execute(storeId)).toContainEqual(role);
    expect(await useCases.listRoles.execute(bed.deps.ids.next())).not.toContainEqual(role);
  });

  it('are named once, and never as a shared role', async () => {
    await made('Packer', ['orders:read']);
    for (const name of ['packer', ' Packer ', 'owner', 'marketer']) {
      const again = await useCases.createRole.execute(admin(), storeId, {
        name,
        permissions: ['orders:read'],
      });
      expect(again, name).toMatchObject({ ok: false, error: { code: 'validation_error' } });
    }
  });

  it('give nobody more than whoever makes them may do', async () => {
    const lead = actor('store:read', 'staff:manage', 'orders:read');
    const role = await made('Reader', ['orders:read'], lead);
    const refused = {
      ok: false,
      error: { code: 'forbidden', meta: { permission: 'orders:refund' } },
    };
    const more = { name: 'Refunder', permissions: ['orders:refund'] } as const;
    expect(await useCases.createRole.execute(lead, storeId, more)).toMatchObject(refused);
    expect(await useCases.updateRole.execute(lead, storeId, role.id, more)).toMatchObject(refused);

    // Nor do they change, give, take or delete a role above their own.
    const refunder = await made('Refunder', ['orders:refund']);
    const packer = member(role);
    const other = member(refunder);
    const invited = { email: 'new@example.com', roleId: refunder.id };
    for (const attempt of [
      useCases.updateRole.execute(lead, storeId, refunder.id, { permissions: ['orders:read'] }),
      useCases.deleteRole.execute(lead, storeId, refunder.id),
      useCases.changeMemberRole.execute(lead, storeId, packer, refunder.id),
      useCases.changeMemberRole.execute(lead, storeId, other, role.id),
      useCases.removeMember.execute(lead, storeId, other),
      useCases.createInvitation.execute(lead, storeId, invited),
    ]) {
      expect(await attempt).toMatchObject(refused);
    }
    expect(
      await useCases.changeMemberRole.execute(admin(), storeId, packer, refunder.id),
    ).toMatchObject({ ok: true, value: { role: { name: 'Refunder' } } });
  });

  it('change for everybody who has them', async () => {
    const role = await made('Packer', ['orders:read']);
    const packer = member(role);
    const renamed = await useCases.updateRole.execute(admin(), storeId, role.id, {
      name: 'Shipping',
    });
    expect(renamed).toMatchObject({
      ok: true,
      value: { name: 'Shipping', permissions: role.permissions },
    });
    await useCases.updateRole.execute(admin(), storeId, role.id, { permissions: ['media:write'] });
    const access = await useCases.resolveStoreAccess.execute(packer, storeId);
    expect([...(access?.permissions ?? [])]).toEqual(['store:read', 'media:read', 'media:write']);
  });

  it('stay while somebody has them or is invited to, and are gone after', async () => {
    const role = await made('Packer', ['orders:read']);
    const packer = member(role);
    const remove = () => useCases.deleteRole.execute(admin(), storeId, role.id);
    const inUse = { ok: false, error: { code: 'conflict', meta: { reason: 'role_in_use' } } };
    expect(await remove()).toMatchObject(inUse);
    await useCases.removeMember.execute(admin(), storeId, packer);
    const invitation = await useCases.createInvitation.execute(admin(), storeId, {
      email: 'new@example.com',
      roleId: role.id,
    });
    if (!invitation.ok) throw new Error('not invited');
    expect(await remove()).toMatchObject(inUse);
    await useCases.revokeInvitation.execute(storeId, invitation.value.id);
    expect(await remove()).toMatchObject({ ok: true });
    expect(await useCases.listRoles.execute(storeId)).not.toContainEqual(role);
    expect(await remove()).toMatchObject({ ok: false, error: { code: 'not_found' } });
    // Its name is free again.
    await made('Packer', ['orders:read']);
  });

  it('leave the shared roles and those of other stores alone', async () => {
    const analyst = bed.store.role('analyst');
    for (const id of [analyst.id, bed.deps.ids.next()]) {
      expect(
        await useCases.updateRole.execute(admin(), storeId, id, { name: 'Mine' }),
      ).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(await useCases.deleteRole.execute(admin(), storeId, id)).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      });
    }
  });
});

import { PERMISSIONS, ROLE_DEFINITIONS, ROLE_KEYS } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { TEST_ENTITLEMENTS, tenancyTestbed, type TenancyTestbed } from '../test-support/testbed.ts';
import type { StaffActor } from './staff.ts';
import { StoreStaff } from './store-staff.ts';
import { createTenancyUseCases, type TenancyUseCases } from './use-cases.ts';
import { inertTransaction } from '../../../test-support/inert-transaction.ts';

const DAY = 24 * 60 * 60 * 1000;

interface World {
  readonly bed: TenancyTestbed;
  readonly useCases: TenancyUseCases;
  readonly organizationId: Uuid;
  readonly storeId: Uuid;
  readonly ada: Uuid;
  /** Ada as the tenant interceptor admits her: the owner of the store. */
  readonly owner: StaffActor;
  /** Someone whose role is Admin: staff manager without ownership transfer. */
  readonly admin: StaffActor;
}

const OWNER_PERMISSIONS = new Set<string>(PERMISSIONS);
const ADMIN_PERMISSIONS = new Set<string>(ROLE_DEFINITIONS.admin.permissions);

/** Ada signed up, owns the organization and created its store. */
async function world(): Promise<World> {
  const bed = tenancyTestbed();
  const useCases = createTenancyUseCases(bed.deps);
  const ada = bed.accounts.add('ada@example.com', 'Ada Lovelace');
  await useCases.createAccountOrganization.execute(inertTransaction(), {
    userId: ada,
    email: 'ada@example.com',
    name: 'Ada Lovelace',
    now: bed.clock.now(),
  });
  const [organization] = bed.store.organizations.values();
  if (organization === undefined) throw new Error('no organization');
  const created = await useCases.createStore.execute(ada, organization.id, {
    name: 'Northwind Lamps',
    handle: 'northwind',
    countryCode: 'DE',
    currencyCode: 'EUR',
    timezone: 'Europe/Berlin',
    defaultLocale: 'de',
  });
  if (!created.ok) throw new Error('not created');
  return {
    bed,
    useCases,
    organizationId: organization.id,
    storeId: created.value.id,
    ada,
    owner: { userId: ada, permissions: OWNER_PERMISSIONS },
    admin: { userId: ada, permissions: ADMIN_PERMISSIONS },
  };
}

/** Adds an account that is a member of the store with `role`, and of the organization. */
function staff({ bed, organizationId, storeId }: World, email: string, role: string): Uuid {
  const userId = bed.accounts.add(email);
  bed.store.members.push({ organizationId, userId, role: 'member', joinedAt: bed.clock.now() });
  bed.store.storeMembers.push({
    storeId,
    userId,
    roleId: bed.store.role(role).id,
    joinedAt: bed.clock.now(),
  });
  return userId;
}

/** Invites `email` as Ada and has the worker send the email; returns the invitation and token. */
async function invite(
  w: World,
  email: string,
  role = 'analyst',
): Promise<{ readonly id: Uuid; readonly token: string }> {
  const created = await w.useCases.createInvitation.execute(w.owner, w.storeId, {
    email,
    roleId: w.bed.store.role(role).id,
  });
  if (!created.ok) throw new Error(`not invited: ${created.error.message}`);
  await expect(w.useCases.issueInvitationEmail.execute(created.value.id)).resolves.toBe('sent');
  const link = w.bed.sent.at(-1)?.link ?? '';
  return { id: created.value.id, token: link.slice(link.indexOf('#token=') + 7) };
}

describe('roles (P1.4.1)', () => {
  it('offers every store the system roles and the staff presets', async () => {
    const { useCases, storeId } = await world();

    const roles = await useCases.listRoles.execute(storeId);

    expect(roles.map(({ key }) => key)).toEqual(ROLE_KEYS);
    expect(roles.find(({ key }) => key === 'designer')?.permissions).toEqual(
      ROLE_DEFINITIONS.designer.permissions,
    );
  });
});

describe('members (P1.4.4)', () => {
  it('lists the members with their name, email and role, the creator first', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'designer');

    const members = await w.useCases.listMembers.execute(w.storeId);

    expect(members.map(({ userId, email, role }) => [userId, email, role.key])).toEqual([
      [w.ada, 'ada@example.com', 'owner'],
      [bob, 'bob@example.com', 'designer'],
    ]);
  });

  it('changes a member’s role among the roles of the store', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'designer');

    const changed = await w.useCases.changeMemberRole.execute(
      w.admin,
      w.storeId,
      bob,
      w.bed.store.role('marketer').id,
    );

    expect(changed).toMatchObject({ ok: true, value: { userId: bob, role: { key: 'marketer' } } });
    expect((await w.useCases.listMembers.execute(w.storeId))[1]?.role.key).toBe('marketer');
  });

  it('refuses an unknown member and a role the store does not have', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'designer');
    const elsewhere = w.bed.deps.ids.next();
    w.bed.store.roles.push({
      id: elsewhere,
      storeId: w.bed.deps.ids.next(),
      key: 'custom',
      name: 'Another store’s role',
      permissions: ['store:read'],
    });

    await expect(
      w.useCases.changeMemberRole.execute(w.admin, w.storeId, w.bed.deps.ids.next(), elsewhere),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
    await expect(
      w.useCases.changeMemberRole.execute(w.admin, w.storeId, bob, elsewhere),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'roleId', code: 'unknown_role' }] },
    });
  });

  it('lets only owners give or take the Owner role', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'admin');
    const ownerRole = w.bed.store.role('owner').id;

    await expect(
      w.useCases.changeMemberRole.execute(w.admin, w.storeId, bob, ownerRole),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { permission: 'store:transfer' } },
    });
    await expect(
      w.useCases.changeMemberRole.execute(w.owner, w.storeId, bob, ownerRole),
    ).resolves.toMatchObject({ ok: true, value: { role: { key: 'owner' } } });
    await expect(
      w.useCases.changeMemberRole.execute(w.admin, w.storeId, w.ada, w.bed.store.role('admin').id),
    ).resolves.toMatchObject({ ok: false, error: { code: 'forbidden' } });
  });

  it('keeps the last owner an owner, and lets an owner step down once another exists', async () => {
    const w = await world();
    const adminRole = w.bed.store.role('admin').id;

    await expect(
      w.useCases.changeMemberRole.execute(w.owner, w.storeId, w.ada, adminRole),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'last_owner' } },
    });
    staff(w, 'bob@example.com', 'owner');
    await expect(
      w.useCases.changeMemberRole.execute(w.owner, w.storeId, w.ada, adminRole),
    ).resolves.toMatchObject({ ok: true, value: { role: { key: 'admin' } } });
  });

  it('removes a member, who leaves the organization with their last store', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'analyst');

    await expect(w.useCases.removeMember.execute(w.admin, w.storeId, bob)).resolves.toEqual({
      ok: true,
      value: undefined,
    });

    expect((await w.useCases.listMembers.execute(w.storeId)).map(({ userId }) => userId)).toEqual([
      w.ada,
    ]);
    expect(w.bed.store.members.map(({ userId }) => userId)).toEqual([w.ada]);
    await expect(w.useCases.removeMember.execute(w.admin, w.storeId, bob)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('never removes the last owner, and removes another owner only for an owner', async () => {
    const w = await world();

    await expect(w.useCases.removeMember.execute(w.owner, w.storeId, w.ada)).resolves.toMatchObject(
      { ok: false, error: { code: 'conflict', meta: { reason: 'last_owner' } } },
    );
    const bob = staff(w, 'bob@example.com', 'owner');
    await expect(w.useCases.removeMember.execute(w.admin, w.storeId, bob)).resolves.toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    await expect(w.useCases.removeMember.execute(w.owner, w.storeId, bob)).resolves.toMatchObject({
      ok: true,
    });
  });

  it('shows the organization’s members to its owners and admins only', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'analyst');
    const stranger = w.bed.accounts.add('eve@example.com');

    await expect(
      w.useCases.listOrganizationMembers.execute(w.ada, w.organizationId),
    ).resolves.toMatchObject({
      ok: true,
      value: [
        { userId: w.ada, role: 'owner', email: 'ada@example.com' },
        { userId: bob, role: 'member', email: 'bob@example.com' },
      ],
    });
    await expect(
      w.useCases.listOrganizationMembers.execute(bob, w.organizationId),
    ).resolves.toMatchObject({ ok: false, error: { code: 'forbidden' } });
    await expect(
      w.useCases.listOrganizationMembers.execute(stranger, w.organizationId),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
  });
});

describe('invitations (P1.4.3)', () => {
  it('invites an address with a role, and asks the worker to email it', async () => {
    const w = await world();

    const created = await w.useCases.createInvitation.execute(w.admin, w.storeId, {
      email: 'bob@example.com',
      roleId: w.bed.store.role('marketer').id,
    });

    expect(created).toMatchObject({
      ok: true,
      value: {
        email: 'bob@example.com',
        status: 'pending',
        role: { key: 'marketer' },
        inviterName: 'Ada Lovelace',
        sentAt: null,
        expiresAt: new Date(w.bed.clock.now().getTime() + 7 * DAY),
      },
    });
    expect(w.bed.requested).toEqual([created.ok ? created.value.id : undefined]);
  });

  it('refuses an address that can open the store, or that has an open invitation', async () => {
    const w = await world();
    staff(w, 'bob@example.com', 'designer');
    const roleId = w.bed.store.role('analyst').id;
    await invite(w, 'carol@example.com');

    for (const email of ['bob@example.com', 'ADA@example.com']) {
      await expect(
        w.useCases.createInvitation.execute(w.admin, w.storeId, { email, roleId }),
      ).resolves.toMatchObject({
        ok: false,
        error: { code: 'conflict', meta: { reason: 'already_member' } },
      });
    }
    await expect(
      w.useCases.createInvitation.execute(w.admin, w.storeId, {
        email: 'Carol@example.com',
        roleId,
      }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'invitation_open' } },
    });
  });

  it('holds a place in the plan for each open invitation (P7.1.2)', async () => {
    const w = await world();
    w.bed.plan.staffMax = 2;
    const roleId = w.bed.store.role('marketer').id;
    const first = await w.useCases.createInvitation.execute(w.owner, w.storeId, {
      email: 'bob@example.com',
      roleId,
    });
    if (!first.ok) throw new Error('not invited');
    const second = { email: 'eve@example.com', roleId };

    expect(await w.useCases.createInvitation.execute(w.owner, w.storeId, second)).toMatchObject({
      ok: false,
      error: { code: 'plan_limit_exceeded' },
    });
    await w.useCases.revokeInvitation.execute(w.storeId, first.value.id);
    expect(await w.useCases.createInvitation.execute(w.owner, w.storeId, second)).toMatchObject({
      ok: true,
    });
  });

  it('is not accepted when the plan allows fewer people by then, and removes nobody', async () => {
    const w = await world();
    const { token } = await invite(w, 'bob@example.com', 'marketer');
    w.bed.plan.staffMax = 1;
    const input = {
      token,
      signedIn: null,
      account: { name: 'Bob', password: 'correct horse battery staple' },
    };

    expect(await w.useCases.acceptInvitation.execute(input)).toMatchObject({
      ok: false,
      error: { code: 'plan_limit_exceeded' },
    });
    expect(await w.bed.accounts.byEmail('bob@example.com')).toBeNull();
    expect(w.bed.store.storeMembers).toHaveLength(1);
    w.bed.plan.staffMax = 2;
    expect(await w.useCases.acceptInvitation.execute(input)).toMatchObject({ ok: true });
  });

  it('lets only owners invite an owner, and refuses an unknown role', async () => {
    const w = await world();
    const ownerRole = w.bed.store.role('owner').id;

    await expect(
      w.useCases.createInvitation.execute(w.admin, w.storeId, {
        email: 'bob@example.com',
        roleId: ownerRole,
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'forbidden' } });
    await expect(
      w.useCases.createInvitation.execute(w.owner, w.storeId, {
        email: 'bob@example.com',
        roleId: w.bed.deps.ids.next(),
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation_error' } });
    await expect(
      w.useCases.createInvitation.execute(w.owner, w.storeId, {
        email: 'bob@example.com',
        roleId: ownerRole,
      }),
    ).resolves.toMatchObject({ ok: true });
  });

  it('emails a link in the inviter’s language that only the newest sending makes work', async () => {
    const w = await world();
    const first = await invite(w, 'bob@example.com');

    expect(w.bed.sent).toEqual([
      {
        to: 'bob@example.com',
        storeName: 'Northwind Lamps',
        inviterName: 'Ada Lovelace',
        locale: 'en',
        link: `https://admin.test/accept-invitation#token=${first.token}`,
      },
    ]);
    await expect(w.useCases.previewInvitation.execute(first.token)).resolves.toMatchObject({
      ok: true,
      value: {
        email: 'bob@example.com',
        storeName: 'Northwind Lamps',
        organizationName: 'Ada Lovelace',
        inviterName: 'Ada Lovelace',
        role: { key: 'analyst' },
        status: 'pending',
        hasAccount: false,
      },
    });

    await w.useCases.resendInvitation.execute(w.storeId, first.id);
    await w.useCases.issueInvitationEmail.execute(first.id);
    const link = w.bed.sent.at(-1)?.link ?? '';

    await expect(w.useCases.previewInvitation.execute(first.token)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(
      w.useCases.previewInvitation.execute(link.slice(link.indexOf('#token=') + 7)),
    ).resolves.toMatchObject({ ok: true });
  });

  it('lists open invitations newest first, expired ones too, until accepted or revoked', async () => {
    const w = await world();
    const bob = await invite(w, 'bob@example.com');
    w.bed.clock.advance(8 * DAY);
    const carol = await invite(w, 'carol@example.com');
    const dave = await invite(w, 'dave@example.com');
    await w.useCases.revokeInvitation.execute(w.storeId, dave.id);

    const listed = await w.useCases.listInvitations.execute(w.storeId, { limit: 25, after: null });

    expect(listed.map(({ id, status }) => [id, status])).toEqual([
      [carol.id, 'pending'],
      [bob.id, 'expired'],
    ]);
  });

  it('lists them a page at a time, each page after the last one listed (API design §6.1)', async () => {
    const w = await world();
    const bob = await invite(w, 'bob@example.com');
    const carol = await invite(w, 'carol@example.com');
    w.bed.clock.advance(1_000);
    const dave = await invite(w, 'dave@example.com');

    const first = await w.useCases.listInvitations.execute(w.storeId, { limit: 2, after: null });
    const last = first.at(-1);
    const second = await w.useCases.listInvitations.execute(w.storeId, {
      limit: 2,
      after: last === undefined ? null : { createdAt: last.createdAt, id: last.id },
    });

    // Bob and Carol share an instant: the identifier orders them.
    expect(first.map(({ id }) => id)).toEqual([dave.id, carol.id]);
    expect(second.map(({ id }) => id)).toEqual([bob.id]);
  });

  it('renews an expired invitation when it is resent, but not a revoked one', async () => {
    const w = await world();
    const bob = await invite(w, 'bob@example.com');
    w.bed.clock.advance(8 * DAY);

    await expect(w.useCases.resendInvitation.execute(w.storeId, bob.id)).resolves.toMatchObject({
      ok: true,
      value: { status: 'pending', expiresAt: new Date(w.bed.clock.now().getTime() + 7 * DAY) },
    });
    await expect(w.useCases.revokeInvitation.execute(w.storeId, bob.id)).resolves.toEqual({
      ok: true,
      value: undefined,
    });
    await expect(w.useCases.resendInvitation.execute(w.storeId, bob.id)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(w.useCases.revokeInvitation.execute(w.storeId, bob.id)).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    await expect(w.useCases.issueInvitationEmail.execute(bob.id)).resolves.toBe('skipped');
  });

  it('is accepted by the signed-in account of the invited address, once', async () => {
    const w = await world();
    const bob = w.bed.accounts.add('bob@example.com', 'Bob');
    const { token } = await invite(w, 'Bob@Example.com', 'designer');
    w.bed.clock.advance(60_000);

    const accepted = await w.useCases.acceptInvitation.execute({
      token,
      signedIn: { userId: bob, email: 'bob@example.com' },
    });

    expect(accepted).toEqual({
      ok: true,
      value: { organizationId: w.organizationId, storeId: w.storeId, accountCreated: false },
    });
    expect(w.bed.store.members.at(-1)).toMatchObject({ userId: bob, role: 'member' });
    expect(w.bed.store.audited.at(-1)).toEqual({
      action: 'invitation.accepted',
      userId: bob,
      organizationId: w.organizationId,
      storeId: w.storeId,
      resourceId: expect.any(String) as unknown,
      occurredAt: w.bed.clock.now(),
    });
    await expect(w.useCases.resolveStoreAccess.execute(bob, w.storeId)).resolves.toMatchObject({
      permissions: new Set(ROLE_DEFINITIONS.designer.permissions),
    });
    await expect(
      w.useCases.acceptInvitation.execute({
        token,
        signedIn: { userId: bob, email: 'bob@example.com' },
      }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
    expect(await w.useCases.listInvitations.execute(w.storeId, { limit: 25, after: null })).toEqual(
      [],
    );
  });

  it('creates the invited person’s account when the address has none', async () => {
    const w = await world();
    const { token } = await invite(w, 'carol@example.com');

    const accepted = await w.useCases.acceptInvitation.execute({
      token,
      signedIn: null,
      account: { name: 'Carol', password: 'correct horse battery' },
    });

    expect(accepted).toMatchObject({ ok: true, value: { accountCreated: true } });
    const carol = await w.bed.deps.accounts.byEmail('carol@example.com');
    expect(carol).toMatchObject({ name: 'Carol', emailVerified: true });
    await expect(
      w.useCases.resolveStoreAccess.execute(carol?.id ?? w.ada, w.storeId),
    ).resolves.not.toBeNull();
  });

  it('refuses another account, no account at all, and a new account for a taken address', async () => {
    const w = await world();
    const eve = w.bed.accounts.add('eve@example.com');
    w.bed.accounts.add('bob@example.com');
    const { token } = await invite(w, 'bob@example.com');

    await expect(
      w.useCases.acceptInvitation.execute({
        token,
        signedIn: { userId: eve, email: 'eve@example.com' },
      }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { reason: 'email_mismatch' } },
    });
    await expect(
      w.useCases.acceptInvitation.execute({ token, signedIn: null }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'unauthenticated' } });
    await expect(
      w.useCases.acceptInvitation.execute({
        token,
        signedIn: null,
        account: { name: 'Bob', password: 'correct horse battery' },
      }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'account_exists' } },
    });
    expect(w.bed.store.storeMembers).toHaveLength(1);
  });

  it('refuses an expired, a revoked and an unknown link', async () => {
    const w = await world();
    const bob = w.bed.accounts.add('bob@example.com');
    const signedIn = { userId: bob, email: 'bob@example.com' };
    const expired = await invite(w, 'bob@example.com');
    w.bed.clock.advance(7 * DAY);

    await expect(
      w.useCases.acceptInvitation.execute({ token: expired.token, signedIn }),
    ).resolves.toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'expired' } },
    });
    await expect(w.useCases.previewInvitation.execute(expired.token)).resolves.toMatchObject({
      ok: true,
      value: { status: 'expired', hasAccount: true },
    });
    await w.useCases.revokeInvitation.execute(w.storeId, expired.id);
    await expect(
      w.useCases.acceptInvitation.execute({ token: expired.token, signedIn }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
    await expect(
      w.useCases.acceptInvitation.execute({ token: 'unknown', signedIn }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'not_found' } });
    await expect(w.useCases.previewInvitation.execute('unknown')).resolves.toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });
});

describe('my account (P1.4.5)', () => {
  it('lists my organizations, and each store I open with my role and permissions', async () => {
    const w = await world();
    const bob = staff(w, 'bob@example.com', 'order_fulfiller');
    const outsider = w.bed.accounts.add('eve@example.com');
    w.bed.store.members.push({
      organizationId: w.organizationId,
      userId: outsider,
      role: 'member',
      joinedAt: w.bed.clock.now(),
    });

    const ada = await w.useCases.getMe.execute(w.ada);
    const mine = await w.useCases.getMe.execute(bob);

    expect(ada.organizations.map(({ role }) => role)).toEqual(['owner']);
    expect(
      ada.stores.map(({ store, role, permissions }) => [store.id, role.key, permissions]),
    ).toEqual([[w.storeId, 'owner', PERMISSIONS]]);
    expect(mine.organizations.map(({ role }) => role)).toEqual(['member']);
    expect(mine.stores.map(({ role, permissions }) => [role.key, permissions])).toEqual([
      ['order_fulfiller', ROLE_DEFINITIONS.order_fulfiller.permissions],
    ]);
    await expect(w.useCases.getMe.execute(outsider)).resolves.toMatchObject({ stores: [] });
  });

  it('gives each store’s entitlements and flags, and the flags outside every store (P1.7.4)', async () => {
    const w = await world();

    const me = await w.useCases.getMe.execute(w.ada);

    expect(me.stores.map(({ entitlements, flags }) => [entitlements, flags])).toEqual([
      [TEST_ENTITLEMENTS, { new_checkout: true }],
    ]);
    expect(me.flags).toEqual({ new_checkout: false });
  });
});

describe('the people who hold a permission (NTF-001)', () => {
  it('are the owners and members whose role has it, as long as their account is on', async () => {
    const fixture = await world();
    const { bed, storeId, ada } = fixture;
    const fulfiller = staff(fixture, 'sam@example.com', 'order_fulfiller');
    staff(fixture, 'dana@example.com', 'designer');
    const gone = staff(fixture, 'gone@example.com', 'order_fulfiller');
    const account = bed.accounts.accounts.get(gone);
    if (account === undefined) throw new Error('no account');
    bed.accounts.accounts.set(gone, { ...account, active: false });
    const people = new StoreStaff(bed.deps);

    await expect(people.withPermission(storeId, 'orders:read')).resolves.toEqual([
      { userId: ada, email: 'ada@example.com', locale: 'en', owner: true },
      { userId: fulfiller, email: 'sam@example.com', locale: 'en', owner: false },
    ]);
    await expect(people.withPermission(ada, 'orders:read')).resolves.toEqual([]);
  });
});

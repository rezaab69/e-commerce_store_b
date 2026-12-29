// Roles, staff and invitations end to end (P1.4.1 to P1.4.5): HTTP into the API, invitation
// emails sent by the worker, PostgreSQL and Valkey in containers. Tables are read as the system
// role to see what the API stored.
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { ROLE_DEFINITIONS, ROLE_KEYS } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

let harness: Harness;
let system: Pool;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: inject('testServices').database.system });
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

async function roleId(merchant: Merchant, key: string): Promise<string> {
  const roles = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/roles`, {
    cookie: merchant.cookie,
  });
  const role = (roles.body.data as { id: string; key: string }[]).find((r) => r.key === key);
  if (role === undefined) throw new Error(`no role ${key}`);
  return role.id;
}

async function invite(merchant: Merchant, email: string, key = 'analyst') {
  return harness.call('POST', `/admin/v1/stores/${merchant.storeId}/invitations`, {
    cookie: merchant.cookie,
    body: { email, roleId: await roleId(merchant, key) },
  });
}

describe('roles (P1.4.1)', () => {
  it('are seeded once, shared by every store, and equal to the contracts’ definitions', async () => {
    const merchant = await harness.merchantWithStore('roles');
    const { rows } = await system.query<{ key: string; name: string; permissions: string[] }>(
      `select key, name, permissions from platform.roles where store_id is null order by key`,
    );
    const listed = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/roles`, {
      cookie: merchant.cookie,
    });

    expect(rows).toEqual(
      [...ROLE_KEYS].sort().map((key) => ({
        key,
        name: ROLE_DEFINITIONS[key].name,
        permissions: ROLE_DEFINITIONS[key].permissions,
      })),
    );
    expect(
      (listed.body.data as { key: string; kind: string; permissions: string[] }[]).map(
        ({ key, kind, permissions }) => ({ key, kind, permissions }),
      ),
    ).toEqual(
      ROLE_KEYS.map((key) => ({
        key,
        kind: ROLE_DEFINITIONS[key].kind,
        permissions: ROLE_DEFINITIONS[key].permissions,
      })),
    );
  });
});

describe('a store’s own roles (P8.7.1, IDN-012)', () => {
  it('open to a member what they hold, from the next request, and go when nobody has them', async () => {
    const merchant = await harness.merchantWithStore('ownroles');
    const store = `/admin/v1/stores/${merchant.storeId}`;
    const call = (
      method: string,
      path: string,
      body?: unknown,
      { cookie }: { readonly cookie: string } = merchant,
    ) =>
      harness.call(method, `${store}${path}`, {
        cookie,
        ...(body === undefined ? {} : { body }),
      });

    const role = await call('POST', '/roles', { name: 'Packer', permissions: ['orders:fulfill'] });
    expect(role.status, role.text).toBe(201);
    expect(role.body).toMatchObject({
      key: role.body.id,
      kind: 'custom',
      permissions: ['store:read', 'orders:read', 'orders:fulfill'],
    });
    const again = await call('POST', '/roles', { name: 'PACKER', permissions: ['orders:read'] });
    expect(again.status).toBe(422);
    const owners = await call('POST', '/roles', { name: 'Boss', permissions: ['store:transfer'] });
    expect(owners.status).toBe(422);

    const packer = await harness.staff(merchant, String(role.body.key), 'packer');
    expect((await call('GET', '/orders', undefined, packer)).status).toBe(200);
    expect((await call('GET', '/products', undefined, packer)).status).toBe(403);
    const path = `/roles/${String(role.body.id)}`;
    expect((await call('PATCH', path, { permissions: ['products:read'] })).status).toBe(200);
    expect((await call('GET', '/orders', undefined, packer)).status).toBe(403);
    expect((await call('GET', '/products', undefined, packer)).status).toBe(200);

    const refused = await call('DELETE', path);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ meta: { reason: 'role_in_use' } });
    expect((await call('DELETE', `/members/${packer.userId}`)).status).toBe(204);
    expect((await call('DELETE', path)).status).toBe(204);
    // Its name is free again, and the invitation that named it is still there to read.
    expect(
      (await call('POST', '/roles', { name: 'packer', permissions: ['orders:read'] })).status,
    ).toBe(201);
  });

  it('let nobody make themselves more than they are', async () => {
    const merchant = await harness.merchantWithStore('ladder');
    const store = `/admin/v1/stores/${merchant.storeId}`;
    const lead = await harness.call('POST', `${store}/roles`, {
      cookie: merchant.cookie,
      body: { name: 'Lead', permissions: ['staff:manage', 'orders:read'] },
    });
    expect(lead.status, lead.text).toBe(201);
    const person = await harness.staff(merchant, String(lead.body.key), 'lead');
    for (const [method, path, body] of [
      ['PATCH', `/roles/${String(lead.body.id)}`, { permissions: ['orders:refund'] }],
      ['POST', '/roles', { name: 'Higher', permissions: ['payments:manage'] }],
      ['PATCH', `/members/${person.userId}`, { roleId: await roleId(merchant, 'designer') }],
    ] as const) {
      const reply = await harness.call(method, `${store}${path}`, { cookie: person.cookie, body });
      expect(reply.status, `${method} ${path}`).toBe(403);
    }
  });

  it('are never deleted while they are given', async () => {
    const merchant = await harness.merchantWithStore('rolerace');
    const store = `/admin/v1/stores/${merchant.storeId}`;
    const { cookie } = merchant;
    const member = await harness.staff(merchant, 'analyst', 'racer');
    for (let round = 0; round < 5; round += 1) {
      const role = await harness.call('POST', `${store}/roles`, {
        cookie,
        body: { name: `Round ${String(round)}`, permissions: ['orders:read'] },
      });
      const roleId = String(role.body.id);
      const [given, deleted] = await Promise.all([
        harness.call('PATCH', `${store}/members/${member.userId}`, { cookie, body: { roleId } }),
        harness.call('DELETE', `${store}/roles/${roleId}`, { cookie }),
      ]);
      const both = [given.status, deleted.status];
      expect(
        [
          [200, 409],
          [422, 204],
        ],
        JSON.stringify(both),
      ).toContainEqual(both);
    }
  });
});

describe('saved views of the lists (P8.7.5)', () => {
  it('are the team’s, one for each name, also of two at the same moment', async () => {
    const merchant = await harness.merchantWithStore('views');
    const path = `/admin/v1/stores/${merchant.storeId}/saved-views`;
    const view = (name: string, cookie = merchant.cookie) =>
      harness.call('POST', path, {
        cookie,
        body: { list: 'products', name, query: { status: 'draft', sort: '-createdAt' } },
      });
    const both = await Promise.all([view('Drafts'), view('DRAFTS')]);
    expect(both.map(({ status }) => status).toSorted()).toEqual([201, 409]);

    // Somebody else, who may read products but not manage the store.
    const packer = await harness.staff(merchant, 'order_fulfiller');
    const seen = await harness.call('GET', `${path}?list=products`, { cookie: packer.cookie });
    expect(seen.status, seen.text).toBe(200);
    expect(seen.body.data).toMatchObject([
      { query: { status: 'draft', sort: '-createdAt' }, deletable: false },
    ]);
    const [{ id }] = seen.body.data as [{ id: string }];
    const remove = (cookie: string) => harness.call('DELETE', `${path}/${id}`, { cookie });
    expect((await remove(packer.cookie)).status).toBe(403);
    expect((await view('Mine', packer.cookie)).status).toBe(201);
    expect((await remove(merchant.cookie)).status).toBe(204);
    expect((await remove(merchant.cookie)).status).toBe(404);
  });
});

describe('invitations (P1.4.3)', () => {
  it('bring a new person in: email, preview, a new verified account, and the store', async () => {
    const merchant = await harness.merchantWithStore('inviter');
    const email = `newcomer-${merchant.handle}@example.com`;

    const invited = await invite(merchant, email, 'designer');
    const token = await harness.invitationToken(email);
    const preview = await harness.call('POST', '/auth/v1/invitations/preview', { body: { token } });
    const accepted = await harness.call('POST', '/auth/v1/invitations/accept', {
      body: { token, account: { name: 'Newcomer', password: 'correct horse battery' } },
    });

    expect(invited).toMatchObject({
      status: 201,
      body: { email, status: 'pending', role: { key: 'designer' }, invitedBy: { name: 'inviter' } },
    });
    expect(harness.sent.findLast((message) => message.to === email)?.subject).toBe(
      `inviter invited you to ${merchant.storeName}`,
    );
    expect(preview).toMatchObject({
      status: 200,
      body: { email, storeName: merchant.storeName, hasAccount: false, status: 'pending' },
    });
    expect(accepted).toMatchObject({
      status: 200,
      body: { storeId: merchant.storeId, accountCreated: true },
    });
    const { rows } = await system.query<{ verified: boolean; organizations: string }>(
      `select u.email_verified_at is not null as verified,
              (select count(*) from platform.organization_members m where m.user_id = u.id)::text
                as organizations
         from platform.users u where u.email = $1`,
      [email],
    );
    expect(rows).toEqual([{ verified: true, organizations: '1' }]);
    const members = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/members`, {
      cookie: merchant.cookie,
    });
    expect(
      (members.body.data as { email: string; role: { key: string } }[]).map((m) => [
        m.email,
        m.role.key,
      ]),
    ).toEqual([
      [merchant.email, 'owner'],
      [email, 'designer'],
    ]);
    const replay = await harness.call('POST', '/auth/v1/invitations/accept', {
      body: { token, account: { name: 'Again', password: 'correct horse battery' } },
    });
    expect(replay.status).toBe(404);
  });

  it('are accepted by an existing account, signed in as the invited address only', async () => {
    const owner = await harness.merchantWithStore('host');
    const guest = await harness.merchantWithStore('guest');
    const stranger = await harness.merchantWithStore('stranger');
    await invite(owner, guest.email, 'marketer');
    const token = await harness.invitationToken(guest.email);

    const anonymous = await harness.call('POST', '/auth/v1/invitations/accept', {
      body: { token },
    });
    const wrong = await harness.call('POST', '/auth/v1/invitations/accept', {
      cookie: stranger.cookie,
      body: { token },
    });
    const taken = await harness.call('POST', '/auth/v1/invitations/accept', {
      body: { token, account: { name: 'Guest', password: 'correct horse battery' } },
    });
    const right = await harness.call('POST', '/auth/v1/invitations/accept', {
      cookie: guest.cookie,
      body: { token },
    });

    expect([anonymous.status, wrong.status, taken.status, right.status]).toEqual([
      401, 403, 409, 200,
    ]);
    expect(wrong.body).toMatchObject({ meta: { reason: 'email_mismatch' } });
    expect(taken.body).toMatchObject({ meta: { reason: 'account_exists' } });
    const me = await harness.call('GET', '/admin/v1/me', { cookie: guest.cookie });
    expect(
      (me.body.stores as { id: string; role: { key: string } }[]).map((s) => [s.id, s.role.key]),
    ).toEqual([
      [owner.storeId, 'marketer'],
      [guest.storeId, 'owner'],
    ]);
    // Oldest first: the host signed up before the guest.
    expect(
      (me.body.organizations as { id: string; role: string }[]).map((o) => [o.id, o.role]),
    ).toEqual([
      [owner.organizationId, 'member'],
      [guest.organizationId, 'owner'],
    ]);
  });

  it('store only the hash of a link, which resending replaces and revoking ends', async () => {
    const merchant = await harness.merchantWithStore('resender');
    const email = `twice-${merchant.handle}@example.com`;
    const invited = await invite(merchant, email);
    const first = await harness.invitationToken(email);
    const id = String(invited.body.id);

    const resent = await harness.call(
      'POST',
      `/admin/v1/stores/${merchant.storeId}/invitations/${id}/resend`,
      { cookie: merchant.cookie },
    );
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (harness.sent.filter((message) => message.to === email).length > 1) break;
      await sleep(50);
    }
    const second = await harness.invitationToken(email);
    const { rows } = await system.query<{ token_hash: string }>(
      `select token_hash from platform.invitations where email = $1`,
      [email],
    );

    expect(resent.status).toBe(200);
    expect(second).not.toBe(first);
    expect(rows).toEqual([{ token_hash: createHash('sha256').update(second).digest('hex') }]);
    expect(
      (await harness.call('POST', '/auth/v1/invitations/preview', { body: { token: first } }))
        .status,
    ).toBe(404);

    const revoked = await harness.call(
      'DELETE',
      `/admin/v1/stores/${merchant.storeId}/invitations/${id}`,
      { cookie: merchant.cookie },
    );
    const listed = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}/invitations`, {
      cookie: merchant.cookie,
    });
    const accepted = await harness.call('POST', '/auth/v1/invitations/accept', {
      body: { token: second, account: { name: 'Late', password: 'correct horse battery' } },
    });

    expect(revoked.status).toBe(204);
    expect(listed.body.data).toEqual([]);
    expect(accepted.status).toBe(404);
  });

  it('refuse a second open invitation and an address that can already open the store', async () => {
    const merchant = await harness.merchantWithStore('doubles');
    const email = `once-${merchant.handle}@example.com`;
    await invite(merchant, email);

    const again = await invite(merchant, email.toUpperCase());
    const self = await invite(merchant, merchant.email);

    expect([again.status, self.status]).toEqual([409, 409]);
    expect(again.body).toMatchObject({ meta: { reason: 'invitation_open' } });
    expect(self.body).toMatchObject({ meta: { reason: 'already_member' } });
  });
});

describe('members (P1.4.4)', () => {
  it('change role, leave, and never lose the last owner', async () => {
    const merchant = await harness.merchantWithStore('team');
    const helper = await harness.staff(merchant, 'analyst');
    const base = `/admin/v1/stores/${merchant.storeId}/members`;

    const promoted = await harness.call('PATCH', `${base}/${helper.userId}`, {
      cookie: merchant.cookie,
      body: { roleId: await roleId(merchant, 'admin') },
    });
    const selfRemoval = await harness.call('DELETE', `${base}/${merchant.userId}`, {
      cookie: merchant.cookie,
    });
    const ownerByAdmin = await harness.call('DELETE', `${base}/${merchant.userId}`, {
      cookie: helper.cookie,
    });
    const removed = await harness.call('DELETE', `${base}/${helper.userId}`, {
      cookie: merchant.cookie,
    });
    const afterwards = await harness.call('GET', `/admin/v1/stores/${merchant.storeId}`, {
      cookie: helper.cookie,
    });

    expect(promoted).toMatchObject({ status: 200, body: { role: { key: 'admin' } } });
    expect(selfRemoval).toMatchObject({ status: 409, body: { meta: { reason: 'last_owner' } } });
    expect(ownerByAdmin).toMatchObject({
      status: 403,
      body: { meta: { permission: 'store:transfer' } },
    });
    expect(removed.status).toBe(204);
    expect(afterwards.status).toBe(404);
    // A member of the organization in no store of it any more has left the organization.
    const { rows } = await system.query(
      `select 1 from platform.organization_members m
         join platform.users u on u.id = m.user_id where u.email = $1`,
      [helper.email],
    );
    expect(rows).toEqual([]);
  });

  it('keep an owner when two owners step down at the same moment', async () => {
    const merchant = await harness.merchantWithStore('pair');
    const partner = await harness.staff(merchant, 'owner');
    const adminRole = await roleId(merchant, 'admin');
    const base = `/admin/v1/stores/${merchant.storeId}/members`;

    const results = await Promise.all([
      harness.call('PATCH', `${base}/${merchant.userId}`, {
        cookie: merchant.cookie,
        body: { roleId: adminRole },
      }),
      harness.call('PATCH', `${base}/${partner.userId}`, {
        cookie: partner.cookie,
        body: { roleId: adminRole },
      }),
    ]);

    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    const { rows } = await system.query<{ owners: string }>(
      `select count(*)::text as owners from platform.store_members m
         join platform.roles r on r.id = m.role_id
        where m.store_id = $1 and r.key = 'owner' and r.store_id is null`,
      [merchant.storeUuid],
    );
    expect(rows).toEqual([{ owners: '1' }]);
  });

  it('are listed for the organization’s owners', async () => {
    const merchant = await harness.merchantWithStore('roster');
    const helper = await harness.staff(merchant, 'designer');

    const listed = await harness.call(
      'GET',
      `/admin/v1/organizations/${merchant.organizationId}/members`,
      { cookie: merchant.cookie },
    );

    expect(
      (listed.body.data as { email: string; role: string }[]).map((m) => [m.email, m.role]),
    ).toEqual([
      [merchant.email, 'owner'],
      [helper.email, 'member'],
    ]);
  });
});

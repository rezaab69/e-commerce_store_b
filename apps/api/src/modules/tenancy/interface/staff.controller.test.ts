// Staff, invitations and `GET /me` over HTTP and the in-memory test bed, through the tenant
// interceptor and the module's store access: statuses, permissions and the mapping of use-case
// results to contract bodies. The same flows against PostgreSQL and the worker are in
// staff.int.test.ts, and every role against every route in authorization.int.test.ts.
import { Writable } from 'node:stream';

import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import {
  PERMISSIONS,
  ROLE_DEFINITIONS,
  ROLE_KEYS,
  LEGAL_ROUTES,
  STAFF_ROUTES,
  TENANCY_ROUTES,
} from '@sb/contracts';
import { appError, createUuidV7Generator, err, ok, parseTypeId } from '@sb/core';
import { afterEach, describe, expect, it } from 'vitest';

import { loadApiEnv } from '../../../env.ts';
import type { AuditEntry } from '../../../runtime/audit/audit-log.ts';
import { StoreAuditTrail } from '../../../runtime/audit/store-audit-trail.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { EndpointInterceptor } from '../../../runtime/http/endpoint.ts';
import {
  createFastifyAdapter,
  initHttpApp,
  NEST_HTTP_OPTIONS,
} from '../../../runtime/http/http-app.ts';
import { ProblemFilter } from '../../../runtime/http/problem-filter.ts';
import { createLogger } from '../../../runtime/logging/logger.ts';
import { RuntimeModule } from '../../../runtime/runtime.module.ts';
import { STORE_ACCESS } from '../../../runtime/tokens.ts';
import { AccountCreationHooks, SessionAuthenticator } from '../../identity/index.ts';
import { createTenancyUseCases, type TenancyUseCases } from '../application/use-cases.ts';
import { TENANCY_USE_CASES } from '../tenancy.tokens.ts';
import { tenancyTestbed, type TenancyTestbed } from '../test-support/testbed.ts';
import { AccountOrganizationHook } from './account-organization.hook.ts';
import { InvitationAcceptanceController } from './invitation-acceptance.controller.ts';
import { StaffController } from './staff.controller.ts';
import { TenancyStoreAccess } from './store-access.ts';
import { TenancyController } from './tenancy.controller.ts';

import { BROWSER_HEADERS } from '../../../../test/browser.ts';
import { inertTransaction } from '../../../test-support/inert-transaction.ts';

const env = loadApiEnv({ overrides: { APP_ENV: 'test' } });
const logger = createLogger({
  service: 'api',
  level: 'silent',
  environment: 'test',
  version: '0',
  destination: new Writable({
    write: (_chunk, _encoding, callback) => {
      callback();
    },
  }),
});

const running: NestFastifyApplication[] = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((app) => app.close()));
});

function uuidIn(typeId: string): string {
  const parsed = parseTypeId(typeId);
  return parsed.ok ? parsed.value.uuid : '';
}

/** The entries the endpoint interceptor records, in order. */
const audited: AuditEntry[] = [];
const audit = {
  record: (entry: AuditEntry): Promise<void> => {
    audited.push(entry);
    return Promise.resolve();
  },
};

interface World {
  readonly app: NestFastifyApplication;
  readonly bed: TenancyTestbed;
  readonly useCases: TenancyUseCases;
  readonly organizationId: string;
  readonly storeId: string;
  /** How everybody signed in. */
  readonly proof: { hasSecondFactor: boolean; recentlyProven: boolean };
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

async function call(
  app: NestFastifyApplication,
  method: Method,
  url: string,
  cookie?: string,
  body?: object,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.inject({
    method,
    url,
    headers: { ...BROWSER_HEADERS, ...(cookie === undefined ? {} : { cookie }) },
    ...(body === undefined ? {} : { payload: body }),
  });
  return {
    status: response.statusCode,
    body: response.body === '' ? {} : (JSON.parse(response.body) as Record<string, unknown>),
  };
}

/** Ada signs up and creates a store; Bob has an account and nothing else. */
async function start(): Promise<World> {
  const bed = tenancyTestbed();
  const useCases = createTenancyUseCases(bed.deps);
  const ada = bed.accounts.add('ada@example.com', 'Ada');
  bed.accounts.add('bob@example.com', 'Bob');
  const proof = { hasSecondFactor: false, recentlyProven: true };
  // Signs requests in by cookie: `ada` is ada@example.com, and so on.
  const visitors = {
    visitor: async (cookie: string | undefined) => {
      const account =
        cookie === undefined ? null : await bed.accounts.byEmail(`${cookie}@example.com`);
      return account === null
        ? err(appError('unauthenticated', 'Sign in to continue.'))
        : ok({
            userId: account.id,
            sessionId: account.id,
            email: account.email,
            name: account.name,
            locale: account.locale,
            emailVerified: true,
            hasSecondFactor: proof.hasSecondFactor,
            recentlyProven: proof.recentlyProven,
            support: null,
          });
    },
  };
  /** Nobody visits a store here, so whoever may visit has an account. */
  const sessions = { ...visitors, authenticate: visitors.visitor };
  const hooks = new AccountCreationHooks();
  const moduleRef = await Test.createTestingModule({
    imports: [RuntimeModule.forRoot(env, logger)],
    controllers: [TenancyController, StaffController, InvitationAcceptanceController],
    providers: [
      { provide: TENANCY_USE_CASES, useValue: useCases },
      { provide: SessionAuthenticator, useValue: sessions },
      { provide: AccountCreationHooks, useValue: hooks },
      AccountOrganizationHook,
      { provide: STORE_ACCESS, useClass: TenancyStoreAccess },
      { provide: UnitOfWork, useValue: { run: (_store: unknown, fn: () => unknown) => fn() } },
      { provide: StoreAuditTrail, useValue: audit },
      { provide: APP_FILTER, useClass: ProblemFilter },
      { provide: APP_INTERCEPTOR, useClass: EndpointInterceptor },
    ],
  }).compile();
  const ids = createUuidV7Generator();
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment -- Nest declares its options as a class; an object literal is its documented form
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(ids), {
    ...NEST_HTTP_OPTIONS,
    logger: false,
  });
  await initHttpApp(app, {
    env,
    logger,
    ids,
    contracts: [...TENANCY_ROUTES, ...STAFF_ROUTES, ...LEGAL_ROUTES],
  });
  running.push(app);
  await hooks.run(inertTransaction(), {
    userId: ada,
    email: 'ada@example.com',
    name: 'Ada',
    now: bed.clock.now(),
  });
  const organizations = await call(app, 'GET', '/admin/v1/organizations', 'ada');
  const [organization] = organizations.body.data as { id: string }[];
  const organizationId = organization?.id ?? '';
  const created = await call(
    app,
    'POST',
    `/admin/v1/organizations/${organizationId}/stores`,
    'ada',
    {
      name: 'Northwind Lamps',
      handle: 'northwind',
      countryCode: 'DE',
      currencyCode: 'EUR',
      timezone: 'Europe/Berlin',
      defaultLocale: 'de',
    },
  );
  return { app, bed, useCases, organizationId, storeId: String(created.body.id), proof };
}

async function roleId({ app, storeId }: World, key: string): Promise<string> {
  const roles = await call(app, 'GET', `/admin/v1/stores/${storeId}/roles`, 'ada');
  return (
    (roles.body.data as { id: string; key: string }[]).find((role) => role.key === key)?.id ?? ''
  );
}

/** Ada invites Bob with `key`; the worker sends; returns the invitation and its link's token. */
async function inviteBob(world: World, key: string): Promise<{ id: string; token: string }> {
  const invited = await call(
    world.app,
    'POST',
    `/admin/v1/stores/${world.storeId}/invitations`,
    'ada',
    {
      email: 'bob@example.com',
      roleId: await roleId(world, key),
    },
  );
  const uuid = world.bed.requested.at(-1);
  if (invited.status !== 201 || uuid === undefined) {
    throw new Error(`not invited: ${JSON.stringify(invited.body)}`);
  }
  const id = String(invited.body.id);
  await world.useCases.issueInvitationEmail.execute(uuid);
  const link = world.bed.sent.at(-1)?.link ?? '';
  return { id, token: link.slice(link.indexOf('#token=') + 7) };
}

describe('GET /admin/v1/me (P1.4.5)', () => {
  it('shows my account, my organizations, and each store with my role and permissions', async () => {
    const { app, storeId, organizationId } = await start();

    const me = await call(app, 'GET', '/admin/v1/me', 'ada');
    const anonymous = await call(app, 'GET', '/admin/v1/me');

    expect(me).toMatchObject({
      status: 200,
      body: {
        user: { email: 'ada@example.com', name: 'Ada', locale: 'en', emailVerified: true },
        organizations: [{ id: organizationId, role: 'owner' }],
        stores: [
          {
            id: storeId,
            organizationId,
            handle: 'northwind',
            status: 'trial',
            role: { key: 'owner', name: 'Owner' },
            permissions: [...PERMISSIONS],
          },
        ],
      },
    });
    expect(anonymous.status).toBe(401);
  });
});

describe('POST /admin/v1/agreements (P7.6.4)', () => {
  it('takes what GET /me asks for, and answers 409 for an old text', async () => {
    const { app } = await start();
    const { body } = await call(app, 'GET', '/admin/v1/me', 'ada');
    const { agreements } = body as { agreements: object[] };
    const old = { agreements: [{ ...agreements[0], version: '2020-01-01' }] };

    expect((await call(app, 'POST', '/admin/v1/agreements', 'ada', old)).status).toBe(409);
    expect((await call(app, 'POST', '/admin/v1/agreements', undefined, old)).status).toBe(401);
    const accepted = await call(app, 'POST', '/admin/v1/agreements', 'ada', { agreements });
    expect(accepted.status).toBe(204);
    const after = await call(app, 'GET', '/admin/v1/me', 'ada');
    expect(after.body).toMatchObject({ agreements: [] });
  });
});

describe('staff over HTTP (P1.4.3, P1.4.4)', () => {
  it('lists the roles a member can be given, with their permissions', async () => {
    const { app, storeId } = await start();

    const roles = await call(app, 'GET', `/admin/v1/stores/${storeId}/roles`, 'ada');

    expect(roles.status).toBe(200);
    expect(
      (roles.body.data as { key: string; kind: string; permissions: string[] }[]).map(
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

  it('invites, lists, previews and accepts; then changes and removes the member', async () => {
    const world = await start();
    const { app, storeId } = world;
    audited.length = 0;
    const { id, token } = await inviteBob(world, 'analyst');

    const listed = await call(app, 'GET', `/admin/v1/stores/${storeId}/invitations`, 'ada');
    const preview = await call(app, 'POST', '/auth/v1/invitations/preview', undefined, { token });
    const accepted = await call(app, 'POST', '/auth/v1/invitations/accept', 'bob', { token });
    const members = await call(app, 'GET', `/admin/v1/stores/${storeId}/members`, 'ada');
    const bob = (members.body.data as { userId: string }[])[1]?.userId ?? '';
    const refused = await call(app, 'GET', `/admin/v1/stores/${storeId}/members`, 'bob');
    const changed = await call(app, 'PATCH', `/admin/v1/stores/${storeId}/members/${bob}`, 'ada', {
      roleId: await roleId(world, 'admin'),
    });
    const removed = await call(app, 'DELETE', `/admin/v1/stores/${storeId}/members/${bob}`, 'ada');

    expect(listed).toMatchObject({
      status: 200,
      body: {
        data: [
          {
            id,
            email: 'bob@example.com',
            status: 'pending',
            role: { key: 'analyst' },
            invitedBy: { name: 'Ada' },
            sentAt: '2026-11-22T10:00:00.000Z',
            expiresAt: '2026-11-29T10:00:00.000Z',
          },
        ],
      },
    });
    expect(preview).toMatchObject({
      status: 200,
      body: {
        email: 'bob@example.com',
        storeName: 'Northwind Lamps',
        organizationName: 'Ada',
        inviterName: 'Ada',
        role: { key: 'analyst', name: 'Analyst (read-only)' },
        status: 'pending',
        hasAccount: true,
      },
    });
    expect(accepted).toMatchObject({ status: 200, body: { storeId, accountCreated: false } });
    expect(
      (members.body.data as { email: string; role: { key: string } }[]).map((m) => [
        m.email,
        m.role.key,
      ]),
    ).toEqual([
      ['ada@example.com', 'owner'],
      ['bob@example.com', 'analyst'],
    ]);
    expect(refused).toMatchObject({
      status: 403,
      body: { code: 'forbidden', meta: { permission: 'staff:manage' } },
    });
    expect(changed).toMatchObject({ status: 200, body: { userId: bob, role: { key: 'admin' } } });
    expect(removed.status).toBe(204);
    const bobUuid = uuidIn(bob);
    expect(
      audited.map(({ action, resourceType, resourceId, summary }) => ({
        action,
        resourceType,
        resourceId,
        summary,
      })),
    ).toEqual([
      {
        action: 'invitation.created',
        resourceType: 'invitation',
        resourceId: uuidIn(id),
        summary: { fields: ['email', 'roleId'], role: 'analyst' },
      },
      {
        action: 'member.role_changed',
        resourceType: 'member',
        resourceId: bobUuid,
        summary: { fields: ['roleId'], role: 'admin' },
      },
      { action: 'member.removed', resourceType: 'member', resourceId: bobUuid, summary: {} },
    ]);
    expect(audited[0]?.actor).toEqual({ type: 'user', id: expect.any(String) as unknown });
  });

  it('resends and revokes an invitation, and answers 404 for an unknown one', async () => {
    const world = await start();
    const { app, storeId } = world;
    const { id } = await inviteBob(world, 'designer');
    const base = `/admin/v1/stores/${storeId}/invitations`;

    const resent = await call(app, 'POST', `${base}/${id}/resend`, 'ada');
    const revoked = await call(app, 'DELETE', `${base}/${id}`, 'ada');
    const again = await call(app, 'DELETE', `${base}/${id}`, 'ada');

    expect(resent).toMatchObject({ status: 200, body: { id, status: 'pending' } });
    expect(revoked.status).toBe(204);
    expect(again).toMatchObject({ status: 404, body: { code: 'not_found' } });
  });

  it('refuses the last owner’s removal, and an owner invitation from someone who cannot transfer', async () => {
    const world = await start();
    const { app, storeId } = world;
    const me = await call(app, 'GET', '/admin/v1/me', 'ada');
    const ada = (me.body.user as { id: string }).id;
    const { token } = await inviteBob(world, 'admin');
    await call(app, 'POST', '/auth/v1/invitations/accept', 'bob', { token });

    const last = await call(app, 'DELETE', `/admin/v1/stores/${storeId}/members/${ada}`, 'ada');
    const ownerInvite = await call(app, 'POST', `/admin/v1/stores/${storeId}/invitations`, 'bob', {
      email: 'carol@example.com',
      roleId: await roleId(world, 'owner'),
    });

    expect(last).toMatchObject({ status: 409, body: { meta: { reason: 'last_owner' } } });
    expect(ownerInvite).toMatchObject({
      status: 403,
      body: { meta: { permission: 'store:transfer' } },
    });
  });

  it('creates the account of a new person who accepts', async () => {
    const world = await start();
    const created = await call(
      world.app,
      'POST',
      `/admin/v1/stores/${world.storeId}/invitations`,
      'ada',
      {
        email: 'carol@example.com',
        roleId: await roleId(world, 'marketer'),
      },
    );
    const requested = world.bed.requested.at(-1);
    if (requested === undefined) throw new Error('no invitation email requested');
    await world.useCases.issueInvitationEmail.execute(requested);
    const link = world.bed.sent.at(-1)?.link ?? '';

    const accepted = await call(world.app, 'POST', '/auth/v1/invitations/accept', undefined, {
      token: link.slice(link.indexOf('#token=') + 7),
      account: { name: 'Carol', password: 'correct horse battery' },
    });

    expect(created.status).toBe(201);
    expect(accepted).toMatchObject({ status: 200, body: { accountCreated: true } });
  });

  it('lists the organization’s members to its owner', async () => {
    const { app, organizationId } = await start();

    const listed = await call(
      app,
      'GET',
      `/admin/v1/organizations/${organizationId}/members`,
      'ada',
    );
    const stranger = await call(
      app,
      'GET',
      `/admin/v1/organizations/${organizationId}/members`,
      'bob',
    );

    expect(listed).toMatchObject({
      status: 200,
      body: { data: [{ email: 'ada@example.com', name: 'Ada', role: 'owner' }] },
    });
    expect(stranger.status).toBe(404);
  });
});

describe('how people of an organization sign in (IDN-009)', () => {
  it('asks for a recent proof before a role changes, unless the role may not', async () => {
    const world = await start();
    const { app, storeId, proof } = world;
    const { token } = await inviteBob(world, 'designer');
    await call(app, 'POST', '/auth/v1/invitations/accept', 'bob', { token });
    const members = await call(app, 'GET', `/admin/v1/stores/${storeId}/members`, 'ada');
    const bob = (members.body.data as { userId: string; email: string }[]).find(
      ({ email }) => email === 'bob@example.com',
    );
    const path = `/admin/v1/stores/${storeId}/members/${bob?.userId ?? ''}`;
    const change = { roleId: await roleId(world, 'admin') };
    proof.recentlyProven = false;

    const byAda = await call(app, 'PATCH', path, 'ada', change);
    const byBob = await call(app, 'PATCH', path, 'bob', change);

    expect(byAda).toMatchObject({
      status: 403,
      body: { code: 'reauthentication_required', meta: { method: 'password' } },
    });
    expect(byBob).toMatchObject({ status: 403, body: { code: 'forbidden' } });
    // What is not sensitive goes on.
    expect((await call(app, 'GET', `/admin/v1/stores/${storeId}/members`, 'ada')).status).toBe(200);
  });

  it('keeps out whoever has no second factor where the organization requires one', async () => {
    const world = await start();
    const { app, storeId, organizationId, proof } = world;
    const { token } = await inviteBob(world, 'designer');
    await call(app, 'POST', '/auth/v1/invitations/accept', 'bob', { token });
    const organization = `/admin/v1/organizations/${organizationId}`;

    const without = await call(app, 'PATCH', organization, 'ada', { mfaRequired: true });
    proof.hasSecondFactor = true;
    proof.recentlyProven = false;
    const long = await call(app, 'PATCH', organization, 'ada', { mfaRequired: true });
    proof.recentlyProven = true;
    const required = await call(app, 'PATCH', organization, 'ada', { mfaRequired: true });
    proof.hasSecondFactor = false;

    expect(without).toMatchObject({ status: 403, body: { code: 'mfa_enrollment_required' } });
    expect(long).toMatchObject({ body: { code: 'reauthentication_required' } });
    expect(required).toMatchObject({ status: 200, body: { mfaRequired: true } });
    const refused = [
      await call(app, 'GET', organization, 'ada'),
      await call(app, 'PATCH', organization, 'ada', { mfaRequired: false }),
      await call(app, 'GET', `${organization}/members`, 'ada'),
      await call(app, 'POST', `${organization}/stores`, 'ada', {
        name: 'Another',
        handle: 'another',
        countryCode: 'DE',
        currencyCode: 'EUR',
        timezone: 'Europe/Berlin',
        defaultLocale: 'de',
      }),
      await call(app, 'GET', `/admin/v1/stores/${storeId}`, 'ada'),
      await call(app, 'GET', `/admin/v1/stores/${storeId}`, 'bob'),
    ];
    for (const answer of refused) {
      expect(answer).toMatchObject({ status: 403, body: { code: 'mfa_enrollment_required' } });
    }
    const me = await call(app, 'GET', '/admin/v1/me', 'bob');
    expect(me).toMatchObject({
      status: 200,
      body: { user: { hasMfa: false }, stores: [{ id: storeId, needsMfa: true }] },
    });
    proof.hasSecondFactor = true;
    expect((await call(app, 'GET', `/admin/v1/stores/${storeId}`, 'bob')).status).toBe(200);
  });
});

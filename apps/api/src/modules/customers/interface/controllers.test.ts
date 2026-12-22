// The customer routes of both APIs over the in-memory test bed: what they answer, against the
// contracts, and what they refuse. The same routes over HTTP and PostgreSQL are in
// customers.int.test.ts.
import { createCustomer, getCustomer, getCustomerProfile, listCustomers } from '@sb/contracts';
import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, manualClock } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { OutboxCustomerEvents } from '../infrastructure/outbox-customer-events.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { StorefrontCaller } from '../../../runtime/tenant/storefront-context.ts';
import type { StoreDirectory } from '../../tenancy/index.ts';
import type { SignInLimiter } from '../application/ports.ts';
import { SIGN_IN_LIMITS } from '../domain/sign-in.ts';
import { customerTestbed } from '../test-support/testbed.ts';
import { CustomersController } from './customers.controller.ts';
import { ShopperAccountController } from './shopper-account.controller.ts';
import { ShopperSessions } from './shopper-sessions.ts';

const ids = createUuidV7Generator({ clock: manualClock(new Date('2026-12-22T09:00:00.000Z')) });
const storeId = ids.next();
const EMAIL = 'ada@example.test';
const SHOPPER_IP = '203.0.113.7';
const SERVER_IP = '10.0.0.2';

const staff: StoreContext = {
  storeId,
  actor: {
    kind: 'user',
    userId: ids.next(),
    organizationRole: 'owner',
    storeRoleId: null,
    permissions: new Set(),
  },
};

function callerOf(client: 'first_party' | 'headless'): StorefrontCaller {
  return {
    context: { storeId, actor: { kind: 'storefront', client } },
    profile: {
      id: storeId,
      handle: 'lamps',
      name: 'Lamps',
      status: 'active',
      countryCode: 'DE',
      currencyCode: 'EUR',
      defaultLocale: 'en',
      timezone: 'Europe/Berlin',
      primaryDomain: 'lamps.example',
    },
    previewThemeId: null,
  };
}
const caller = callerOf('first_party');

const ADDRESS = {
  firstName: 'Ada',
  lastName: 'Byron',
  company: '',
  address1: '12 St James’s Square',
  address2: '',
  city: 'London',
  regionCode: '',
  postalCode: 'SW1Y 4JH',
  countryCode: 'GB',
  phone: '',
};
/** What a route gets, whose contract has only the parts `given`. */
const input = <T extends object>(given: T) => ({
  params: undefined,
  query: undefined,
  body: undefined,
  expectedVersion: undefined,
  ...given,
});
const CUSTOMER = {
  email: EMAIL,
  firstName: 'Ada',
  lastName: 'Byron',
  phone: '',
  note: 'Pays late',
  tags: ['vip'],
  acceptsMarketing: true,
};

function world({ enabled = true } = {}) {
  const bed = customerTestbed();
  const hits: Parameters<SignInLimiter['hit']>[] = [];
  const limited = { retryAfter: null as number | null };
  // The test bed has no transactions: a unit only runs its work.
  const units = {
    run: <T>(_context: StoreContext, work: () => Promise<T>) => work(),
  } as unknown as UnitOfWork;
  const sessions = new ShopperSessions(bed.signIn, {
    execute: () => Promise.resolve({ enabled, version: 1 }),
  });
  const shopper = new ShopperAccountController(units, bed.useCases, bed.signIn, sessions, {
    hit: (...hit) => {
      hits.push(hit);
      return Promise.resolve(limited.retryAfter);
    },
  });
  const admin = new CustomersController(bed.useCases, {
    currencyOf: () => Promise.resolve('EUR'),
  } as unknown as StoreDirectory);

  /** Signs `EMAIL` in and answers the session. */
  const signIn = async (userAgent?: string) => {
    await shopper.requestCode(caller, input({ body: { email: EMAIL } }), SERVER_IP, SHOPPER_IP);
    const issued = await bed.signIn.issueCode(bed.requested.at(-1)!);
    const body = { email: EMAIL, code: issued?.code ?? '' };
    return shopper.verify(caller, input({ body }), SERVER_IP, SHOPPER_IP, userAgent);
  };
  return { bed, shopper, admin, hits, limited, signIn };
}

const problem = (code: string, more: object = {}) => ({ error: { code, ...more } });

describe('a shopper signing in', () => {
  it('gets a session of 30 days and the profile, without what staff wrote', async () => {
    const { admin, signIn } = world();
    await admin.create(staff, input({ body: CUSTOMER }));

    const session = await signIn('a browser');

    expect(session.expiresAt).toBe('2027-01-21T10:00:00.000Z');
    expect(session.customer).toMatchObject({ email: EMAIL, firstName: 'Ada' });
    expect(getCustomerProfile.responses[200].parse(session.customer)).toEqual(session.customer);
    expect(session.customer).not.toHaveProperty('note');
    expect(session.customer).not.toHaveProperty('tags');
  });

  it('is counted by the address the storefront server names, never by the server’s', async () => {
    const { shopper, hits } = world();
    const ask = (named: string | undefined, from = caller) =>
      shopper.requestCode(from, input({ body: { email: ' ADA@example.test' } }), SERVER_IP, named);
    const counted = () => hits.splice(0).map(([{ scope, value }]) => [scope, value]);
    const byEmail = ['email', `${storeId}:${EMAIL}`];

    await ask(SHOPPER_IP);
    expect(counted()).toEqual([['ip', SHOPPER_IP], byEmail]);
    await ask(undefined);
    expect(counted()).toEqual([byEmail]);
    await ask('not an address');
    expect(counted()).toEqual([byEmail]);
    // A headless client can send any header: only its own address counts.
    await ask(SHOPPER_IP, callerOf('headless'));
    expect(counted()).toEqual([['ip', SERVER_IP], byEmail]);
  });

  it('is told how long to wait when over a limit, before anything is sent or checked', async () => {
    const { bed, shopper, hits, limited } = world();
    limited.retryAfter = 180;
    const refused = problem('rate_limited', { meta: { retryAfterSeconds: 180 } });

    await expect(
      shopper.requestCode(caller, input({ body: { email: EMAIL } }), SERVER_IP, undefined),
    ).rejects.toMatchObject(refused);
    await expect(
      shopper.verify(
        caller,
        input({ body: { email: EMAIL, code: '000000' } }),
        SERVER_IP,
        SHOPPER_IP,
        '',
      ),
    ).rejects.toMatchObject(refused);

    expect(bed.requested).toEqual([]);
    expect(hits.map(([, rule]) => rule)).toEqual([
      SIGN_IN_LIMITS.requestsPerEmail,
      SIGN_IN_LIMITS.attemptsPerIp,
    ]);
  });

  it('is refused a wrong code, and everything where the store offers no accounts', async () => {
    const wrong = input({ body: { email: EMAIL, code: '999999' } });
    await expect(
      world().shopper.verify(caller, wrong, SERVER_IP, undefined, undefined),
    ).rejects.toMatchObject(
      problem('validation_error', { issues: [expect.objectContaining({ code: 'invalid_code' })] }),
    );

    const { bed, shopper } = world({ enabled: false });
    const forbidden = problem('forbidden');
    await expect(
      shopper.requestCode(caller, input({ body: { email: EMAIL } }), SERVER_IP, undefined),
    ).rejects.toMatchObject(forbidden);
    await expect(
      shopper.verify(caller, wrong, SERVER_IP, undefined, undefined),
    ).rejects.toMatchObject(forbidden);
    await expect(shopper.profile(caller, 't'.repeat(43))).rejects.toMatchObject(forbidden);
    expect(bed.requested).toEqual([]);
  });
});

describe('a signed-in shopper', () => {
  it('changes only the details sent', async () => {
    const { shopper, signIn } = world();
    const { token } = await signIn();

    const changed = await shopper.updateProfile(
      caller,
      input({ body: { firstName: 'Augusta', acceptsMarketing: true } }),
      token,
    );

    expect(changed).toMatchObject({
      firstName: 'Augusta',
      lastName: '',
      marketing: { accepted: true, source: 'account', changedAt: '2026-12-22T10:00:00.000Z' },
    });
    expect(await shopper.profile(caller, token)).toEqual(changed);
  });

  it('keeps addresses', async () => {
    const { shopper, signIn } = world();
    const { token } = await signIn();

    const first = await shopper.addAddress(
      caller,
      input({ body: { ...ADDRESS, isDefault: false } }),
      token,
    );
    const second = await shopper.addAddress(
      caller,
      input({ body: { ...ADDRESS, city: 'Leeds', isDefault: false } }),
      token,
    );
    expect([first.isDefault, second.isDefault]).toEqual([true, false]);

    const params = { addressId: second.id };
    const moved = await shopper.updateAddress(
      caller,
      input({ params, body: { city: 'York', isDefault: true } }),
      token,
    );
    expect(moved).toEqual({ ...second, city: 'York', isDefault: true });
    await shopper.updateAddress(caller, input({ params, body: { phone: '1' } }), token);

    await shopper.deleteAddress(caller, input({ params }), token);
    expect(await shopper.addresses(caller, token)).toEqual({ data: [first] });
    await expect(shopper.deleteAddress(caller, input({ params }), token)).rejects.toMatchObject(
      problem('not_found'),
    );
    await expect(
      shopper.deleteAddress(caller, input({ params: { addressId: 'addr_no' } }), token),
    ).rejects.toMatchObject(problem('not_found'));
  });

  it('is nobody after signing out, without a token, or with one of the wrong shape', async () => {
    const { shopper, signIn } = world();
    const { token } = await signIn();
    const nobody = problem('unauthenticated');

    await shopper.signOut(caller, token);

    await expect(shopper.profile(caller, token)).rejects.toMatchObject(nobody);
    await expect(shopper.addresses(caller, undefined)).rejects.toMatchObject(nobody);
    await expect(shopper.addresses(caller, 'short')).rejects.toMatchObject(nobody);
    await expect(shopper.signOut(caller, undefined)).rejects.toMatchObject(nobody);
  });
});

describe('customers for staff', () => {
  it('are created and read with their note, tags, consent and spending', async () => {
    const { admin } = world();

    const created = await admin.create(staff, input({ body: CUSTOMER }));

    expect(createCustomer.responses[201].parse(created)).toEqual(created);
    expect(created).toMatchObject({
      note: 'Pays late',
      tags: ['vip'],
      state: 'guest',
      totalSpent: { amount: 0, currency: 'EUR' },
      lastOrderAt: null,
      marketing: { accepted: true, source: 'admin' },
      addresses: [],
    });
    const params = { customerId: created.id };
    const read = await admin.get(staff, input({ params }));
    expect(getCustomer.responses[200].parse(read)).toEqual(created);
    await expect(admin.create(staff, input({ body: CUSTOMER }))).rejects.toMatchObject(
      problem('conflict'),
    );
  });

  it('are listed in pages', async () => {
    const { admin } = world();
    await admin.create(staff, input({ body: CUSTOMER }));
    await admin.create(staff, input({ body: { ...CUSTOMER, email: 'eve@example.test' } }));
    const sort = { field: 'createdAt', direction: 'desc' } as const;

    const page = await admin.list(staff, input({ query: { limit: 1, sort } }));
    expect(listCustomers.responses[200].parse(page)).toEqual(page);
    expect(page.data).toHaveLength(1);
    expect(page.page.nextCursor).not.toBeNull();

    const cursor = page.page.nextCursor ?? '';
    const next = { limit: 5, sort, cursor, q: 'a', state: 'guest' } as const;
    expect((await admin.list(staff, input({ query: next }))).page.nextCursor).toBeNull();
    await expect(
      admin.list(staff, input({ query: { limit: 1, sort, cursor: 'nonsense' } })),
    ).rejects.toMatchObject(problem('validation_error'));
  });

  it('are changed only at the version read; otherwise the current one is answered', async () => {
    const { admin } = world();
    const { id, version } = await admin.create(staff, input({ body: CUSTOMER }));
    const read = { params: { customerId: id }, expectedVersion: version };

    const changed = await admin.update(staff, input({ ...read, body: { firstName: 'Augusta' } }));
    expect(changed).toMatchObject({ firstName: 'Augusta', lastName: 'Byron', note: 'Pays late' });
    expect(changed.version).toBeGreaterThan(version);

    await expect(
      admin.update(staff, input({ ...read, body: { firstName: 'Late' } })),
    ).rejects.toMatchObject({ current: changed });
  });

  it('have addresses, and are not found under another identifier', async () => {
    const { admin } = world();
    const { id } = await admin.create(staff, input({ body: CUSTOMER }));
    const { id: addressId } = await admin.addAddress(
      input({
        params: { customerId: id },
        body: { ...ADDRESS, isDefault: false },
      }),
    );
    const params = { customerId: id, addressId };
    expect(await admin.updateAddress(input({ params, body: { city: 'York' } }))).toMatchObject({
      city: 'York',
      isDefault: true,
    });
    await admin.updateAddress(input({ params, body: { isDefault: true } }));
    await admin.deleteAddress(input({ params }));
    expect((await admin.get(staff, input({ params }))).addresses).toEqual([]);

    const missing = encodeTypeId(ID_PREFIXES.customer, ids.next());
    for (const customerId of [missing, 'cus_no']) {
      await expect(admin.get(staff, input({ params: { customerId } }))).rejects.toMatchObject(
        problem('not_found'),
      );
    }
  });
});

describe('the events of a customer', () => {
  it('name who caused them: the shopper, the member of staff, or the system', async () => {
    const customerId = ids.next();
    const rows: object[] = [];
    const record = async (context: StoreContext, by: 'context' | 'shopper') => {
      const units = {
        context,
        controlTransaction: () => ({
          insert: () => ({
            values: (row: object) => {
              rows.push(row);
              return Promise.resolve();
            },
          }),
        }),
      } as unknown as UnitOfWork;
      const kind = by === 'shopper' ? 'created' : 'updated';
      await new OutboxCustomerEvents(units).record(kind, customerId, by, new Date(0));
    };

    await record(caller.context, 'shopper');
    await record(staff, 'context');
    await record({ storeId, actor: { kind: 'system' } as StoreContext['actor'] }, 'context');

    const payload = { customerId: encodeTypeId(ID_PREFIXES.customer, customerId) };
    const userId = staff.actor.kind === 'user' ? staff.actor.userId : null;
    expect(rows).toMatchObject([
      { type: 'customer.created', actorType: 'shopper', actorId: customerId, storeId, payload },
      { type: 'customer.updated', actorType: 'user', actorId: userId, payload },
      { type: 'customer.updated', actorType: 'system', actorId: null, payload },
    ]);
  });
});

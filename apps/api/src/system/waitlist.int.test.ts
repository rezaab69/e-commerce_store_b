// Opening by steps against PostgreSQL and Valkey (P7.10.2): while sign-up is by invitation, who was
// not invited makes no account and waits; the invitation is an email, and lets that address in.
import { encodeTypeId, ID_PREFIXES, systemClock, type Uuid } from '@sb/core';
import { createDatabase } from '@sb/db';
import { createSystemDatabase } from '@sb/db/system';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../test/api-harness.ts';
import { asControlTransaction } from '../runtime/database/control-transaction.ts';
import type { EmailMessage } from '../runtime/email/email.ts';
import { WaitlistInvitationProcessor } from './waitlist-emails.ts';
import { Waitlist } from './waitlist.ts';

const { database } = inject('testServices');
const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'test',
  maxConnections: 2,
  onIdleError: () => undefined,
});
/** As the API connects, so that its rights are tested too. */
const runtime = createDatabase({
  url: database.runtime,
  applicationName: 'test',
  maxConnections: 2,
  onIdleError: () => undefined,
});
const system = new Pool({ connectionString: database.system });
const FLAG = 'sign_up_by_invitation';
let harness: Harness;

/** What `pnpm flags set` and the console do; a harness started after it sees it at once. */
const byInvitation = (enabled: boolean) =>
  system.query(
    `INSERT INTO platform.feature_flags (key, description, enabled, rules, created_at, updated_at)
     VALUES ($1, 'test', $2, NULL, now(), now())
     ON CONFLICT (key) DO UPDATE SET enabled = excluded.enabled`,
    [FLAG, enabled],
  );

let merchant: Merchant;

beforeAll(async () => {
  // The merchant is there before the platform closes its door.
  const before = await startHarness();
  merchant = await before.merchantWithStore('waitlist').finally(() => before.close());
  await byInvitation(true);
  harness = await startHarness();
});

afterAll(async () => {
  // The other files share the database, and sign merchants up.
  await system.query('DELETE FROM platform.feature_flags WHERE key = $1', [FLAG]);
  await harness.close();
  await Promise.all([system.end(), systemDatabase.close(), runtime.close()]);
});

beforeEach(async () => {
  await harness.resetRateLimits();
  await system.query('DELETE FROM platform.waitlist');
});

const signUp = (email: string) =>
  harness.call('POST', '/auth/v1/signup', {
    body: { email, password: 'correct horse battery', name: 'Ada' },
  });

const join = (email: string, locale = 'en') =>
  harness.call('POST', '/auth/v1/waitlist', { body: { email, locale } });

const accounts = async (email: string): Promise<number> => {
  const { rows } = await system.query<{ count: number }>(
    'SELECT count(*)::int AS count FROM platform.users WHERE email = $1',
    [email],
  );
  return rows[0]?.count ?? 0;
};

describe('sign-up by invitation (P7.10.2)', () => {
  it('lets in who was invited, and nobody else', async () => {
    const refused = await signUp('later@example.test');
    expect(refused.status, refused.text).toBe(403);
    expect(refused.body).toMatchObject({ code: 'forbidden', meta: { reason: 'by_invitation' } });
    expect(await accounts('later@example.test')).toBe(0);

    expect((await join('Later@example.test')).status).toBe(202);
    expect((await signUp('later@example.test')).status).toBe(403);

    const waitlist = new Waitlist(runtime.db);
    await runtime.db.transaction((tx) =>
      waitlist.inviteNext(asControlTransaction(tx), 1, systemClock.now()),
    );
    expect((await signUp('later@example.test')).status).toBe(202);
    expect(await accounts('later@example.test')).toBe(1);
  });

  it('lets in whom a merchant invites to a store, until that is taken back', async () => {
    const { rows } = await system.query<{ id: string }>(
      "SELECT id FROM platform.roles WHERE store_id IS NULL AND key = 'analyst'",
    );
    const roleId = encodeTypeId(ID_PREFIXES.role, (rows[0]?.id ?? '') as Uuid);
    const invite = await harness.call('POST', `/admin/v1/stores/${merchant.storeId}/invitations`, {
      cookie: merchant.cookie,
      body: { email: 'colleague@example.test', roleId },
    });
    expect(invite.status, invite.text).toBe(201);
    expect((await signUp('colleague@example.test')).status).toBe(202);

    await system.query('UPDATE platform.invitations SET revoked_at = now() WHERE email = $1', [
      'colleague@example.test',
    ]);
    expect((await signUp('colleague@example.test')).status).toBe(403);
  });

  it('answers the same for an address that waits already, and keeps its place', async () => {
    expect((await join('ada@example.test')).status).toBe(202);
    const { rows: before } = await system.query('SELECT * FROM platform.waitlist');
    expect((await join('ADA@example.test')).status).toBe(202);
    const { rows: after } = await system.query('SELECT * FROM platform.waitlist');
    expect(after).toEqual(before);
  });

  it('does not let one address fill the list', async () => {
    const replies: number[] = [];
    for (let nth = 0; nth < 6; nth += 1) {
      replies.push((await join(`many-${String(nth)}@example.test`)).status);
    }
    expect(replies).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it('invites the longest waiting first, and nobody twice', async () => {
    for (const name of ['first', 'second', 'third']) await join(`${name}@example.test`);
    const waitlist = new Waitlist(runtime.db);
    const invite = (next: number) =>
      runtime.db.transaction((tx) =>
        waitlist.inviteNext(asControlTransaction(tx), next, systemClock.now()),
      );

    const [one, two] = await Promise.all([invite(1), invite(1)]);

    expect(new Set([...one, ...two]).size).toBe(2);
    expect((await waitlist.waiting()).map(({ email }) => email)).toEqual(['third@example.test']);
    expect(await waitlist.counts()).toEqual({ waiting: 1, invited: 2 });
  });

  it('writes the invitation in the language of who asked, to who is still on the list', async () => {
    await join('sara@example.test', 'fa-IR');
    const sent: EmailMessage[] = [];
    const processor = new WaitlistInvitationProcessor(systemDatabase.db, harness.env, {
      name: 'test',
      send: (message) => {
        sent.push(message);
        return Promise.resolve('1');
      },
      close: () => undefined,
    });
    const { rows } = await system.query<{ id: string }>('SELECT id FROM platform.waitlist');
    const entryId = rows[0]?.id ?? '';

    expect(await processor.process({ entryId })).toBe('gone');
    await system.query('UPDATE platform.waitlist SET invited_at = now()');
    expect(await processor.process({ entryId })).toBe('sent');

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'sara@example.test' });
    expect(sent[0]?.html).toContain('dir="rtl"');
    expect(sent[0]?.text).toContain('/sign-up');
  });
});

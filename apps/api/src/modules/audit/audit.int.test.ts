// The audit log as its store reads it (P7.5.5 Verify; IDN-008): the store's own entries and those of
// its organization, never another's, a page at a time, narrowed, and as a file; and that nobody can
// change what was written.
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import type { AuditLogEntry } from '@sb/contracts';
import { systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { z } from 'zod';

import {
  type Harness,
  type Merchant,
  type Person,
  startHarness,
} from '../../../test/api-harness.ts';

type Entry = z.output<typeof AuditLogEntry>;

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;
let admin: Person;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('audited');
  other = await harness.merchantWithStore('neighbor');
  admin = await harness.staff(merchant, 'admin');
  await createRedirect(merchant, merchant.cookie, '/of-the-owner');
  await createRedirect(merchant, admin.cookie, '/of-the-admin');
  await createRedirect(other, other.cookie, '/of-the-neighbor');
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

async function createRedirect(store: Merchant, cookie: string, from: string): Promise<void> {
  const reply = await harness.call('POST', `/admin/v1/stores/${store.storeId}/redirects`, {
    cookie,
    body: { from, to: '/' },
  });
  expect(reply.status, reply.text).toBe(201);
}

async function log(query = '', { storeId, cookie }: Merchant = merchant) {
  const reply = await harness.call('GET', `/admin/v1/stores/${storeId}/audit-log${query}`, {
    cookie,
  });
  expect(reply.status, reply.text).toBe(200);
  return reply.body as { data: Entry[]; page: { nextCursor: string | null } };
}

describe('GET /audit-log', () => {
  it('says who did what, when and from where, newest first', async () => {
    const { data } = await log();
    const [newest, before] = data.filter(({ action }) => action === 'redirect.created');
    expect(newest).toMatchObject({
      actor: { type: 'user', id: admin.userId, email: admin.email },
      ip: '127.0.0.1',
    });
    expect(before).toMatchObject({ actor: { id: merchant.userId, email: merchant.email } });
    const times = data.map(({ occurredAt }) => occurredAt);
    expect(times).toEqual(times.toSorted().toReversed());
  });

  it('has the organization’s entries, and nothing of another store or organization', async () => {
    const ownActions = (await log()).data.map(({ action }) => action);
    // Written outside the store, to the platform's log.
    expect(ownActions).toContain('store.created');
    expect(ownActions).toContain('invitation.accepted');
    const people = new Set((await log('?limit=100')).data.map(({ actor }) => actor.email));
    expect(people).not.toContain(other.email);
    const neighbors = (await log('?limit=100', other)).data;
    expect(neighbors.some(({ actor }) => actor.email === merchant.email)).toBe(false);
    expect(neighbors.some(({ action }) => action === 'redirect.created')).toBe(true);
  });

  it('is read a page at a time, with nothing twice and nothing left out', async () => {
    const all = (await log('?limit=100')).data.map(({ id }) => id);
    const paged: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof log>> = await log(
        `?limit=2${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
      );
      paged.push(...page.data.map(({ id }) => id));
      cursor = page.page.nextCursor;
    } while (cursor !== null);
    expect(all.length).toBeGreaterThan(4);
    expect(paged).toEqual(all);
  });

  it('is narrowed by person, by area and by time', async () => {
    const ofAdmin = (await log(`?actorId=${admin.userId}`)).data;
    expect(ofAdmin.length).toBeGreaterThan(0);
    expect(ofAdmin.every(({ actor }) => actor.id === admin.userId)).toBe(true);
    const redirects = (await log('?area=redirect')).data;
    expect(redirects.map(({ action }) => action)).toEqual(['redirect.created', 'redirect.created']);
    const boundary = encodeURIComponent(redirects[0]?.occurredAt ?? '');
    expect((await log(`?area=redirect&occurredFrom=${boundary}`)).data).toHaveLength(1);
    expect((await log(`?area=redirect&occurredBefore=${boundary}`)).data).toHaveLength(1);
  });

  it('says that the platform acted, not who of it nor its notes', async () => {
    await system.query(
      `insert into platform.audit_logs
         (id, organization_id, store_id, actor_type, actor_id, action, resource_type, summary, ip, occurred_at)
       select $1, organization_id, id, 'staff', $2, 'store.status_changed', 'store', $3, '198.51.100.9', $4
         from platform.stores where id = $5`,
      [
        randomUUID(),
        randomUUID(),
        { operator: 'someone@platform.example', reason: 'a private note', to: 'active' },
        systemClock.now(),
        merchant.storeUuid,
      ],
    );
    const { data } = await log('?area=store');
    const entry = data.find(({ action }) => action === 'store.status_changed');
    expect(entry).toMatchObject({
      actor: { type: 'staff', id: null, name: null, email: null },
      ip: null,
      summary: { to: 'active' },
    });
    expect(JSON.stringify(entry)).not.toMatch(/someone@|private note|198\.51/);
  });

  it('is closed to a role without the permission, and to other stores', async () => {
    const analyst = await harness.staff(merchant, 'designer');
    const path = `/admin/v1/stores/${merchant.storeId}/audit-log`;
    expect((await harness.call('GET', path, { cookie: analyst.cookie })).status).toBe(403);
    expect((await harness.call('GET', path, { cookie: other.cookie })).status).toBe(404);
  });
});

describe('the export of the audit log', () => {
  const POLL_MS = 200;

  it('writes the same entries to a file, narrowed the same way', async () => {
    const jobs = `/admin/v1/stores/${merchant.storeId}/bulk-jobs`;
    const created = await harness.call('POST', jobs, {
      cookie: merchant.cookie,
      headers: { 'idempotency-key': randomUUID() },
      body: { kind: 'audit_export', filters: { area: 'redirect' } },
    });
    expect(created.status, created.text).toBe(201);
    const { id } = (created.body as { job: { id: string } }).job;
    let job: { status: string; result: { url: string } | null };
    do {
      await sleep(POLL_MS);
      const reply = await harness.call('GET', `${jobs}/${id}`, { cookie: merchant.cookie });
      job = reply.body as typeof job;
    } while (job.status === 'queued' || job.status === 'running');
    expect(job.status).toBe('succeeded');
    const file = await (await fetch(job.result?.url ?? '')).text();
    const rows = file.trimEnd().split(/\r?\n/);
    expect(rows).toHaveLength(3);
    expect(file).toContain(admin.email);
    expect(file).toContain(merchant.email);
    expect(file).not.toContain('store.created');
  });

  it('needs the permission of the log itself', async () => {
    const person = await harness.staff(merchant, 'designer', 'exporting');
    const reply = await harness.call('POST', `/admin/v1/stores/${merchant.storeId}/bulk-jobs`, {
      cookie: person.cookie,
      headers: { 'idempotency-key': randomUUID() },
      body: { kind: 'audit_export', filters: {} },
    });
    expect(reply.status).toBe(403);
  });
});

describe('what was written', () => {
  it.each(['tenant.audit_logs', 'platform.audit_logs'])(
    'cannot be changed or deleted by the platform’s own processes: %s',
    async (table) => {
      const runtime = new Pool({ connectionString: database.runtime });
      try {
        await expect(runtime.query(`update ${table} set action = 'x'`)).rejects.toThrow(
          /permission denied/,
        );
        await expect(runtime.query(`delete from ${table}`)).rejects.toThrow(/permission denied/);
      } finally {
        await runtime.end();
      }
    },
  );
});

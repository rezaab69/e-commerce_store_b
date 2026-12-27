// The archive of a store and the acceptance of legal documents over the running API and worker
// (P7.6.2, P7.6.4), with PostgreSQL, Valkey and object storage in containers.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { LEGAL_VERSIONS } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../test/api-harness.ts';
import { ARCHIVED_TABLES } from './store-archive.ts';

const { database } = inject('testServices');

/** The smallest PNG there is: one transparent pixel. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let harness: Harness;
let runtime: Pool;
let merchant: Merchant;
let other: Merchant;
let folder: string;

beforeAll(async () => {
  harness = await startHarness();
  runtime = new Pool({ connectionString: database.runtime });
  merchant = await harness.merchantWithStore('archived');
  other = await harness.merchantWithStore('neighbour');
  folder = mkdtempSync(path.join(tmpdir(), 'archive-'));
});

afterAll(async () => {
  rmSync(folder, { recursive: true });
  await runtime.end();
  await harness.close();
});

async function call(who: Merchant, method: string, route: string, body?: unknown) {
  const reply = await harness.call(method, `/admin/v1/stores/${who.storeId}${route}`, {
    cookie: who.cookie,
    headers: { 'idempotency-key': randomUUID() },
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (let attempt = 0; attempt < 300; attempt += 1) {
    const value = await read();
    if (done(value)) return value;
    await sleep(100);
  }
  throw new Error('It did not finish');
}

async function upload(who: Merchant): Promise<string> {
  const slot = (await call(who, 'POST', '/media/uploads', {
    filename: 'lamp.png',
    contentType: 'image/png',
    byteSize: PNG.length,
  })) as { media: { id: string }; upload: { url: string; headers: Record<string, string> } };
  const { headers, url } = slot.upload;
  expect((await fetch(url, { method: 'PUT', headers, body: PNG })).status).toBe(200);
  await call(who, 'POST', `/media/${slot.media.id}/complete`);
  await until(
    () => call(who, 'GET', `/media/${slot.media.id}`),
    ({ status }) => status === 'ready',
  );
  return slot.media.id;
}

describe('the archive of a store (DAT-002)', () => {
  it('has all that the store holds, and nothing of another store or that opens anything', async () => {
    await upload(merchant);
    await upload(other);
    for (const who of [merchant, other]) {
      const email = who === merchant ? 'ada@example.test' : 'eve@example.test';
      await call(who, 'POST', '/customers', { email });
      await call(who, 'POST', '/collections', { title: `Collection of ${email}` });
    }

    const { job } = (await call(merchant, 'POST', '/bulk-jobs', { kind: 'store_export' })) as {
      job: { id: string };
    };
    const done = (await until(
      () => call(merchant, 'GET', `/bulk-jobs/${job.id}`),
      ({ status }) => status !== 'queued' && status !== 'running',
    )) as { status: string; result: { url: string; filename: string }; issueCount: number };

    expect(done).toMatchObject({ status: 'succeeded', issueCount: 0 });
    expect(done.result.filename).toMatch(/^store-\d{4}-\d\d-\d\d\.zip$/);
    const reply = await fetch(done.result.url);
    expect(reply.headers.get('content-type')).toBe('application/zip');
    const zip = path.join(folder, 'store.zip');
    writeFileSync(zip, new Uint8Array(await reply.arrayBuffer()));
    const out = path.join(folder, 'out');
    execFileSync('unzip', ['-q', zip, '-d', out]);

    const names = readdirSync(path.join(out, 'data')).toSorted();
    expect(names).toEqual(
      Object.keys(ARCHIVED_TABLES)
        .map((name) => `${name}.json`)
        .toSorted(),
    );
    const read = (name: string) => readFileSync(path.join(out, name), 'utf8');
    const rows = (name: string) =>
      JSON.parse(read(`data/${name}.json`)) as Record<string, unknown>[];
    expect(rows('customers').map(({ email }) => email)).toEqual(['ada@example.test']);
    expect(rows('store_settings')).toHaveLength(1);
    expect(rows('store_settings')[0]).not.toHaveProperty('storefront_password_hash');
    expect(rows('theme_instances').length).toBeGreaterThan(0);
    expect(read('customers.csv')).toContain('ada@example.test');
    expect(read('audit-log.csv')).toContain('customer.created');
    const [picture] = rows('media');
    const files = readdirSync(path.join(out, 'media'));
    expect(files).toEqual([`${String(picture?.id)}-lamp.png`]);
    expect(readFileSync(path.join(out, 'media', files[0] ?? ''))).toEqual(PNG);
    for (const name of [...names.map((file) => `data/${file}`), 'customers.csv']) {
      expect(read(name), name).not.toContain('eve@example.test');
    }
  });

  it('is refused to staff who may not read all of it', async () => {
    const analyst = await harness.staff(merchant, 'catalog_manager');
    const reply = await harness.call('POST', `/admin/v1/stores/${merchant.storeId}/bulk-jobs`, {
      cookie: analyst.cookie,
      headers: { 'idempotency-key': randomUUID() },
      body: { kind: 'store_export' },
    });
    expect(reply.status).toBe(403);
  });
});

describe('accepting the legal documents (DAT-003)', () => {
  const pending = async (cookie: string) => {
    const reply = await harness.call('GET', '/admin/v1/me', { cookie });
    return reply.body.agreements as { document: string; organizationId: string | null }[];
  };
  const accept = (cookie: string, agreements: readonly object[]) =>
    harness.call('POST', '/admin/v1/agreements', { cookie, body: { agreements } });

  it('is asked of a person and of the owner of an organization, once', async () => {
    const asked = await pending(merchant.cookie);
    expect(asked).toEqual([
      { document: 'terms', version: LEGAL_VERSIONS.terms, organizationId: null },
      { document: 'privacy', version: LEGAL_VERSIONS.privacy, organizationId: null },
      { document: 'dpa', version: LEGAL_VERSIONS.dpa, organizationId: merchant.organizationId },
    ]);

    expect((await accept(merchant.cookie, asked)).status).toBe(204);
    expect((await accept(merchant.cookie, asked)).status).toBe(204);

    expect(await pending(merchant.cookie)).toEqual([]);
    const { rows } = await runtime.query(
      `select document, host(ip) as ip from platform.legal_acceptances
        where user_id = (select id from platform.users where email = $1) order by document`,
      [merchant.email],
    );
    expect(rows).toEqual([
      { document: 'dpa', ip: '127.0.0.1' },
      { document: 'privacy', ip: '127.0.0.1' },
      { document: 'terms', ip: '127.0.0.1' },
    ]);
  });

  it('asks a member of staff for their own only', async () => {
    const person = await harness.staff(merchant, 'designer', 'agreeing');
    const documents = (await pending(person.cookie)).map(({ document }) => document);
    expect(documents).toEqual(['terms', 'privacy']);
  });

  it('refuses another organization, and a text that is no longer the current one', async () => {
    const [, , dpa] = await pending(other.cookie);
    expect((await accept(merchant.cookie, [dpa ?? {}])).status).toBe(404);
    const old = { document: 'terms', version: '2020-01-01', organizationId: null };
    expect((await accept(other.cookie, [old])).status).toBe(409);
  });

  it.each([
    "update platform.legal_acceptances set version = 'x'",
    'delete from platform.legal_acceptances',
  ])('leaves records that the platform’s own processes cannot change: %s', async (statement) => {
    await expect(runtime.query(statement)).rejects.toThrow(/permission denied/);
  });
});

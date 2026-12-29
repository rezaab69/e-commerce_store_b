// P8-WP2 Verify, against PostgreSQL, Valkey, the API and the worker: a receiver that is the program
// printed in the guide “Webhooks”, run as it is, takes what the platform signs and nothing else; and
// deliveries to private addresses are refused by the fetcher the platform uses.
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { encodeTypeId, type Uuid } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { setApiAccess } from '../../../test/staff-limit.ts';
import { OutboundFetcher } from '../../runtime/security/outbound-fetcher.ts';
import { ResumeWebhooksProcessor } from './index.ts';

const GUIDE = new URL('../../../../web/content/developers/webhooks.md', import.meta.url);
const { database } = inject('testServices');

/** The addresses of the tests: `receiver.example` is the program of the guide on this machine. */
const real = new OutboundFetcher({
  resolve: (name) => Promise.resolve(name === 'inside.example' ? ['10.0.0.7'] : ['127.0.0.1']),
});
const sentTo: { url: string; body: string; headers: Record<string, string> }[] = [];
let port = 0;
let harness: Harness;
let merchant: Merchant;
let system: Pool;
let folder: string;
let receiver: ChildProcessWithoutNullStreams | undefined;
let heard = '';

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port: free } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return free;
}

/** Starts the guide's receiver with the secret, as a merchant's developer would. */
async function startReceiver(secret: string): Promise<void> {
  receiver?.kill();
  port = await freePort();
  const guide = await readFile(GUIDE, 'utf8');
  const program = /^```js\n([\s\S]*?)\n```$/m.exec(guide)?.[1] ?? '';
  const file = path.join(folder, 'receiver.mjs');
  await writeFile(file, program);
  receiver = spawn(process.execPath, [file], {
    env: { WEBHOOK_SECRET: secret, PORT: String(port) },
  });
  receiver.stdout.on('data', (chunk: Buffer) => {
    heard += chunk.toString('utf8');
  });
  receiver.stderr.on('data', (chunk: Buffer) => {
    heard += `error: ${chunk.toString('utf8')}`;
  });
  await eventually(async () => {
    const answer = await fetch(`http://127.0.0.1:${String(port)}/`, { method: 'POST' });
    return answer.status === 401;
  });
}

async function eventually(isDone: () => Promise<boolean> | boolean): Promise<void> {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      if (await isDone()) return;
    } catch {
      // Not there yet.
    }
    await sleep(100);
  }
  throw new Error(`It did not happen. The receiver wrote: ${heard}`);
}

const admin = async (method: string, suffix: string, body?: unknown) =>
  harness.call(method, `/admin/v1/stores/${merchant.storeId}${suffix}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
  });

async function createWebhook(url: string, topics: readonly string[]) {
  const made = await admin('POST', '/webhooks', { name: 'ERP', url, topics });
  expect(made.status, made.text).toBe(201);
  const { id } = made.body.webhook as { id: string };
  return { id, secret: String(made.body.secret) };
}

interface Delivery {
  readonly id: string;
  readonly eventId: string;
  readonly topic: string;
  readonly status: string;
  readonly attempts: number;
  readonly failure: string | null;
  readonly responseStatus: number | null;
}

async function deliveries(webhookId: string, query = ''): Promise<readonly Delivery[]> {
  const listed = await admin('GET', `/webhooks/${webhookId}/deliveries${query}`);
  expect(listed.status, listed.text).toBe(200);
  return listed.body.data as Delivery[];
}

beforeAll(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'sb-webhooks-'));
  harness = await startHarness({
    webhookFetcher: {
      post: async (url, options) => {
        const { hostname, pathname } = new URL(url);
        if (hostname !== 'receiver.example') return real.post(url, options);
        sentTo.push({ url, body: options.body, headers: { ...options.headers } });
        const answer = await fetch(`http://127.0.0.1:${String(port)}${pathname}`, {
          method: 'POST',
          body: options.body,
          headers: options.headers,
        });
        return answer.status;
      },
    },
  });
  system = new Pool({ connectionString: database.system, max: 1 });
  merchant = await harness.merchantWithStore('webhooks');
  await setApiAccess(harness.api, database.system, merchant.storeUuid);
  // The worker has its own copy of what the plan includes.
  await sleep(200);
});

afterAll(async () => {
  receiver?.kill();
  await harness.close();
  await system.end();
  await rm(folder, { recursive: true, force: true });
});

describe('webhooks (API-005)', () => {
  it('reach a receiver that knows only the guide, which takes nothing that is not genuine', async () => {
    const { id, secret } = await createWebhook('https://receiver.example/hooks', [
      'product.created',
    ]);
    await startReceiver(secret);

    const product = await admin('POST', '/products', { title: 'Desk lamp' });
    expect(product.status, product.text).toBe(201);
    await eventually(() => heard.includes('product.created evt_'));

    const [delivery] = await deliveries(id);
    expect(delivery).toMatchObject({
      topic: 'product.created',
      status: 'delivered',
      attempts: 1,
      responseStatus: 200,
    });
    const detail = await admin('GET', `/webhooks/${id}/deliveries/${String(delivery?.id)}`);
    expect(JSON.parse(String(detail.body.payload))).toMatchObject({
      type: 'product.created',
      storeId: merchant.storeId,
      actor: { type: 'user', id: merchant.userId },
      data: { productId: product.body.id },
    });

    // The same request with another body, an old one, and one signed with another secret.
    const [sent] = sentTo;
    if (sent === undefined) throw new Error('nothing was sent');
    const post = async (body: string, signature: string) =>
      (
        await fetch(`http://127.0.0.1:${String(port)}/hooks`, {
          method: 'POST',
          body,
          headers: { 'SB-Signature': signature },
        })
      ).status;
    const signature = String(sent.headers['SB-Signature']);
    expect(await post(sent.body, signature)).toBe(200);
    expect(await post(sent.body.replace('lamp', 'desk'), `${signature}0`)).toBe(401);
    expect(await post(`${sent.body} `, signature)).toBe(401);
    expect(await post(sent.body, signature.replace(/^t=\d+/, 't=1700000000'))).toBe(401);
    expect(await post(sent.body, '')).toBe(401);
  });

  it('are signed with both secrets after a rotation, and can be sent again from the log', async () => {
    const listed = await admin('GET', '/webhooks');
    const [webhook] = listed.body.data as { id: string }[];
    const id = String(webhook?.id);
    const rotated = await admin('POST', `/webhooks/${id}/rotate-secret`);
    expect(rotated.status, rotated.text).toBe(200);
    const [before] = await deliveries(id);
    sentTo.length = 0;
    heard = '';

    // The receiver still has the old secret for one, and the new one for the other.
    const replayed = await admin('POST', `/webhooks/${id}/deliveries/${String(before?.id)}/replay`);
    expect(replayed.status, replayed.text).toBe(202);
    await eventually(async () => (await deliveries(id))[0]?.status === 'delivered');
    await startReceiver(String(rotated.body.secret));
    const tested = await admin('POST', `/webhooks/${id}/test`);
    expect(tested.status, tested.text).toBe(202);
    await eventually(() => heard.includes('webhook.test evt_'));

    expect(sentTo.map(({ headers }) => headers['SB-Event-Id'])[0]).toBe(before?.eventId);
    // The receiver had handled that event already and did not handle it again.
    expect(heard).not.toContain('product.created');
    const first = await admin('GET', `/webhooks/${id}/deliveries?limit=1`);
    expect(first.body.page).toMatchObject({ hasMore: true });
    const { nextCursor } = first.body.page as { nextCursor: string };
    expect(await deliveries(id, `?limit=2&cursor=${nextCursor}`)).toHaveLength(2);
  });

  it('never go to a private address, whatever its name says', async () => {
    for (const url of [
      'http://receiver.example/hooks',
      'https://receiver.example:8443/hooks',
      'https://user:secret@receiver.example/hooks',
      'https://127.0.0.1/hooks',
      'https://169.254.169.254/latest/meta-data/',
      'https://[::1]/hooks',
      'https://localhost/hooks',
    ]) {
      const refused = await admin('POST', '/webhooks', {
        name: 'Inside',
        url,
        topics: ['product.created'],
      });
      expect(refused.status, `${url}: ${refused.text}`).toBe(422);
    }

    const { id } = await createWebhook('https://inside.example/hooks', ['product.created']);
    await admin('POST', `/webhooks/${id}/test`);
    await eventually(async () => (await deliveries(id))[0]?.status === 'failed');
    expect(await deliveries(id)).toMatchObject([
      { status: 'failed', failure: 'refused', responseStatus: null },
    ]);
    await admin('DELETE', `/webhooks/${id}`);
  });

  it('are found again when their job was lost, and told of when nothing arrives for a week', async () => {
    const { id } = await createWebhook('https://inside.example/hooks', ['page.created']);
    const { rows } = await system.query<{ id: Uuid }>(
      `SELECT id FROM tenant.webhooks WHERE store_id = $1 AND url LIKE '%inside%'`,
      [merchant.storeUuid],
    );
    const uuid = rows[0]?.id ?? ('' as Uuid);
    expect(encodeTypeId('wh', uuid)).toBe(id);
    await system.query(
      `UPDATE tenant.webhooks SET failing_since = now() - interval '8 days' WHERE id = $1`,
      [uuid],
    );
    // As the subscriber writes it, a while ago, and without a job.
    await system.query(
      `INSERT INTO tenant.webhook_deliveries
         (store_id, webhook_id, event_id, topic, payload, status, attempts, created_at, next_attempt_at)
       VALUES ($1, $2, uuidv7(), 'page.created', '{}', 'queued', 0,
               now() - interval '5 minutes', now() - interval '5 minutes')`,
      [merchant.storeUuid, uuid],
    );

    const resume = harness.worker.get(ResumeWebhooksProcessor, { strict: false });
    expect(
      await resume.process({ storeId: merchant.storeUuid, data: {} }, {
        jobId: 'test',
      } as never),
    ).toEqual({ webhooks: 1 });
    await eventually(async () => {
      const listed = await admin('GET', '/webhooks');
      return (listed.body.data as { id: string; disabledReason: string | null }[]).some(
        (webhook) => webhook.id === id && webhook.disabledReason === 'failing',
      );
    });
    expect(await deliveries(id)).toMatchObject([{ status: 'cancelled', attempts: 1 }]);
    await eventually(() =>
      harness.sent.some(({ to, text }) => to === merchant.email && text.includes('inside.example')),
    );
    expect((await admin('POST', `/webhooks/${id}/test`)).status).toBe(409);
  });

  it('are part of the plan', async () => {
    await setApiAccess(harness.api, database.system, merchant.storeUuid, false);
    const refused = await admin('POST', '/webhooks', {
      name: 'ERP',
      url: 'https://receiver.example/hooks',
      topics: ['product.created'],
    });
    expect(refused.body.code).toBe('plan_limit_exceeded');
  });
});

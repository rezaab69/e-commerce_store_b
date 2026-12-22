// Payments end to end (P4-WP6 Verify): HTTP into the API with PostgreSQL and Valkey in containers,
// and the worker. Credentials go in and are seen nowhere again, in no answer, log line or table;
// a signed notification moves a payment, once, however often it comes; and the ledger only grows.
import { readFileSync } from 'node:fs';

import { createUuidV7Generator, encodeTypeId, ID_PREFIXES, money, systemClock } from '@sb/core';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { apiFetch } from '../../../test/contract-check.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { StoreContext } from '../../runtime/tenant/store-context.ts';
import type { PaymentMethod } from './domain/method.ts';
import { PaymentMethods, PaymentSessions } from './index.ts';
import { fakeBank } from './infrastructure/fake-provider.ts';

const { database } = inject('testServices');
const ids = createUuidV7Generator({ clock: systemClock });

const MERCHANT_ID = '7f3a9c51-4be2-4d0e-9a76-c0ffee15dead';
const REPLACED_ID = '0d1c2b3a-5566-4778-8990-facade5ca1ab';
const FAKE = { apiKey: 'api-key-of-the-store', webhookSecret: 'webhook-secret-of-the-store' };

const logs: string[] = [];
let harness: Harness;
let system: Pool;
let store: Merchant;
let context: StoreContext;
let sessions: PaymentSessions;
let card: PaymentMethod;

function admin(method: string, path: string, body?: unknown, merchant = store) {
  return harness.call(method, `/admin/v1/stores/${merchant.storeId}/payments/providers${path}`, {
    cookie: merchant.cookie,
    ...(body === undefined ? {} : { body }),
  });
}

async function start() {
  const started = await sessions.start(context, {
    cartId: ids.next(),
    methodId: card.id,
    amount: money(2_500, 'EUR'),
    idempotencyKey: ids.next(),
    description: 'Order',
    returnUrlOf: (id) => `https://shop.example/return?session=${id}`,
  });
  if (!started.ok || started.value.providerRef === null) throw new Error('Not started');
  return { id: started.value.id, ref: started.value.providerRef };
}

function notify(
  { body, headers }: { readonly body: string; readonly headers: Record<string, string> },
  path = `fake/${store.storeId}/${encodeTypeId(ID_PREFIXES.paymentProvider, card.id)}`,
) {
  return apiFetch(`${harness.url}/webhooks/payments/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body,
  });
}

async function statusOf(id: string): Promise<string | undefined> {
  const { rows } = await system.query<{ status: string }>(
    'SELECT status FROM tenant.payment_sessions WHERE id = $1',
    [id],
  );
  return rows[0]?.status;
}

beforeAll(async () => {
  harness = await startHarness({ onLog: (line) => logs.push(line) });
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('payments');
  context = { storeId: store.storeUuid, actor: { kind: 'system', task: 'test' } };
  sessions = harness.api.get(PaymentSessions, { strict: false });
  const methods = harness.api.get(PaymentMethods, { strict: false });
  const created = await harness.api
    .get(UnitOfWork, { strict: false })
    .run(context, () =>
      methods.create(
        { storeId: store.storeUuid, currency: 'EUR' },
        { provider: 'fake', mode: 'test', displayName: 'Card', enabled: true, credentials: FAKE },
      ),
    );
  if (!created.ok) throw new Error(created.error.message);
  card = created.value;
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

describe('payment methods over HTTP (PAY-003, PAY-006)', () => {
  it('adds, lists, changes and deletes a manual method', async () => {
    const created = await admin('POST', '', {
      provider: 'bank_transfer',
      displayName: 'Bank transfer',
      instructions: 'Transfer to account 12.\nName the order.',
      enabled: true,
    });
    expect(created.status, created.text).toBe(201);
    expect(created.body).toMatchObject({ mode: 'live', credentialsHint: null, enabled: true });
    const id = String(created.body.id);

    expect((await admin('GET', '')).body.data).toEqual([created.body]);
    expect((await admin('PATCH', `/${id}`, { enabled: false })).body).toMatchObject({
      enabled: false,
      instructions: 'Transfer to account 12.\nName the order.',
    });
    expect((await admin('GET', `/${id}`)).body.enabled).toBe(false);
    expect(
      (await admin('PATCH', `/${id}`, { credentials: { merchantId: MERCHANT_ID } })).status,
    ).toBe(422);
    expect((await admin('DELETE', `/${id}`)).status).toBe(204);
    expect((await admin('GET', `/${id}`)).status).toBe(404);
  });

  it('refuses a second one of its kind, also at the same moment', async () => {
    const body = { provider: 'cash_on_delivery', displayName: 'Cash' };
    const replies = await Promise.all([1, 2, 3].map(() => admin('POST', '', body)));

    expect(replies.map(({ status }) => status).toSorted()).toEqual([201, 409, 409]);
  });

  it('keeps a method that was paid with', async () => {
    await start();

    const id = encodeTypeId(ID_PREFIXES.paymentProvider, card.id);
    expect((await admin('DELETE', `/${id}`)).status).toBe(409);
  });
});

describe('credentials (PAY-007)', () => {
  it('go in and never come out: no answer, log line or table holds one', async () => {
    const answers: string[] = [];
    const keep = async (reply: ReturnType<typeof admin>) => {
      const { text, body, status } = await reply;
      answers.push(text);
      return { body, status };
    };
    const zarinpal = {
      provider: 'zarinpal',
      mode: 'test',
      displayName: 'Online',
      credentials: { merchantId: MERCHANT_ID },
    };
    const created = await keep(
      harness.call('POST', `/admin/v1/stores/${store.storeId}/payments/providers`, {
        cookie: store.cookie,
        headers: { 'idempotency-key': 'connect-1' },
        body: zarinpal,
      }),
    );
    expect(created.status).toBe(201);
    expect(created.body.credentialsHint).toBe('dead');
    const id = String(created.body.id);
    // Every way back: read, listed, changed, repeated, refused by each layer.
    await keep(admin('GET', ''));
    await keep(admin('GET', `/${id}`));
    expect((await keep(admin('POST', '', zarinpal))).status).toBe(409);
    // The store does not charge in rials.
    expect((await keep(admin('PATCH', `/${id}`, { enabled: true }))).status).toBe(422);
    expect(
      (
        await keep(
          admin('POST', '', { ...zarinpal, credentials: { merchantId: `${MERCHANT_ID}!` } }),
        )
      ).status,
    ).toBe(422);
    expect((await keep(admin('POST', '', { ...zarinpal, extra: MERCHANT_ID }))).status).toBe(422);
    const malformed = await apiFetch(
      `${harness.url}/admin/v1/stores/${store.storeId}/payments/providers`,
      {
        method: 'POST',
        headers: { cookie: store.cookie, 'content-type': 'application/json' },
        body: `{"credentials":"${MERCHANT_ID}"`,
      },
    );
    expect(malformed.status).toBe(400);
    answers.push(await malformed.text());
    const replaced = await keep(
      admin('PATCH', `/${id}`, { credentials: { merchantId: REPLACED_ID } }),
    );
    expect(replaced.body.credentialsHint).toBe('a1ab');

    const secrets = [MERCHANT_ID, REPLACED_ID, ...Object.values(FAKE)];
    // The logs were on: the requests above are in them.
    expect(logs.join('')).toContain('/payments/providers');
    const tables = await system.query<{ row: string }>(`
      SELECT row_to_json(c)::text AS row FROM tenant.payment_provider_configs c
      UNION ALL SELECT row_to_json(a)::text FROM tenant.audit_logs a
      UNION ALL SELECT row_to_json(e)::text FROM platform.outbox_events e
      UNION ALL SELECT row_to_json(k)::text FROM platform.idempotency_keys k`);
    expect(tables.rows.some(({ row }) => row.includes('payment_provider.created'))).toBe(true);
    const everywhere = [...answers, ...logs, ...tables.rows.map(({ row }) => row)].join('\n');
    for (const secret of secrets) {
      expect(everywhere).not.toContain(secret);
      // A `bytea` is shown in hexadecimal.
      expect(everywhere).not.toContain(Buffer.from(secret).toString('hex'));
    }
  });

  it('are used for the call alone, and open for their own row only', async () => {
    const { rows } = await system.query<{ ciphertext: Buffer; key: string }>(
      `SELECT credentials_encrypted AS ciphertext, credentials_key_id AS key
         FROM tenant.payment_provider_configs WHERE id = $1`,
      [card.id],
    );
    expect(rows[0]?.key).toBe('local');
    const other = await harness.merchantWithStore('payments-other');
    const stolen = ids.next();
    await system.query(
      `INSERT INTO tenant.payment_provider_configs
         (id, store_id, provider, mode, display_name, is_enabled, position, credentials_encrypted,
          credentials_key_id, settings, created_at, updated_at)
       VALUES ($1, $2, 'fake', 'test', 'Stolen', true, 0, $3, 'local', '{}', now(), now())`,
      [stolen, other.storeUuid, rows[0]?.ciphertext],
    );

    await expect(
      sessions.start(
        { ...context, storeId: other.storeUuid },
        {
          cartId: ids.next(),
          methodId: stolen,
          amount: money(2_500, 'EUR'),
          idempotencyKey: ids.next(),
          description: 'Order',
          returnUrlOf: () => 'https://shop.example/return',
        },
      ),
    ).rejects.toThrow();
  });
});

describe('notifications (PAY-005; commerce flows §5.3)', () => {
  it('move a payment once, however often and however fast they come', async () => {
    const { id, ref } = await start();
    fakeBank.pay(ref);
    const message = fakeBank.notification(FAKE, ref, `event-${ref}`);

    const replies = await Promise.all(Array.from({ length: 5 }, () => notify(message)));
    expect(replies.map(({ status }) => status)).toEqual([202, 202, 202, 202, 202]);
    await vi.waitFor(async () => {
      expect(await statusOf(id)).toBe('authorized');
    }, 20_000);

    const stored = await system.query<{ status: string; count: string }>(
      `SELECT status, count(*) FROM tenant.payment_notifications
        WHERE provider_ref = $1 GROUP BY status ORDER BY status`,
      [ref],
    );
    expect(stored.rows.find(({ status }) => status === 'duplicate')?.count).toBe('4');
    const events = await system.query(
      `SELECT type FROM platform.outbox_events WHERE aggregate_id = $1`,
      [id],
    );
    expect(events.rows).toEqual([{ type: 'payment.authorized' }]);
  });

  it('are checked over the bytes sent, and kept when the signature is wrong', async () => {
    const { ref } = await start();
    const { body, headers } = fakeBank.notification(FAKE, ref);

    expect((await notify({ body: ` ${body}`, headers })).status).toBe(401);
    expect((await notify({ body, headers: {} })).status).toBe(401);
    const rejected = await system.query(
      `SELECT payload FROM tenant.payment_notifications WHERE status = 'rejected' AND payload LIKE $1`,
      [`%${ref}%`],
    );
    expect(rejected.rows).toEqual([{ payload: ` ${body}` }, { payload: body }]);
  });

  it('reach only the payment method of the store they name', async () => {
    const other = await harness.merchantWithStore('payments-third');
    const { ref } = await start();
    const message = fakeBank.notification(FAKE, ref);
    const method = encodeTypeId(ID_PREFIXES.paymentProvider, card.id);

    expect((await notify(message, `fake/${other.storeId}/${method}`)).status).toBe(404);
    expect((await notify(message, `zarinpal/${store.storeId}/${method}`)).status).toBe(404);
    expect((await notify(message, `fake/${store.storeId}/pm_nothing`)).status).toBe(404);
  });
});

describe('payments in PostgreSQL', () => {
  it('are worked on by one at a time, and captured once', async () => {
    const { id, ref } = await start();
    fakeBank.pay(ref);
    await sessions.sync(context, id);

    const results = await Promise.all(
      Array.from({ length: 6 }, () => sessions.capture(context, id)),
    );
    for (const result of results) {
      if (result.ok) expect(result.value.status).toBe('captured');
      else expect(result.error.meta.reason).toBe('payment_busy');
    }
    expect(results.some(({ ok }) => ok)).toBe(true);
    const { rows } = await system.query(
      `SELECT t.kind, t.status, t.amount::int, p.kind AS parent
         FROM tenant.transactions t LEFT JOIN tenant.transactions p ON p.id = t.parent_id
        WHERE t.payment_session_id = $1 ORDER BY t.id`,
      [id],
    );
    expect(rows).toEqual([
      { kind: 'authorization', status: 'success', amount: 2_500, parent: null },
      { kind: 'capture', status: 'success', amount: 2_500, parent: 'authorization' },
    ]);
  });

  it('start once for one key, at the same moment', async () => {
    const request = {
      cartId: ids.next(),
      methodId: card.id,
      amount: money(700, 'EUR'),
      idempotencyKey: ids.next(),
      description: 'Order',
      returnUrlOf: () => 'https://shop.example/return',
    };
    const before = fakeBank.payments.size;
    await Promise.all(Array.from({ length: 5 }, () => sessions.start(context, request)));

    expect(fakeBank.payments.size).toBe(before + 1);
  });

  it('leave a ledger the application cannot rewrite', async () => {
    const runtime = new Pool({ connectionString: database.runtime });
    try {
      const run = async (statement: string) => {
        const client = await runtime.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SELECT set_config('app.store_id', $1, true)`, [store.storeUuid]);
          return await client.query(statement);
        } finally {
          await client.query('ROLLBACK');
          client.release();
        }
      };
      await expect(run('UPDATE tenant.transactions SET amount = 1')).rejects.toThrow(
        /permission denied/,
      );
      await expect(run('DELETE FROM tenant.transactions')).rejects.toThrow(/permission denied/);
      const claimed = await run('UPDATE tenant.transactions SET order_id = uuidv7()');
      expect(claimed.rowCount).toBeGreaterThan(0);
    } finally {
      await runtime.end();
    }
  });

  it('hold no column for card data', () => {
    const migration = readFileSync(
      new URL('../../../../../packages/db/migrations/0025_payments.sql', import.meta.url),
      'utf8',
    );

    expect(migration).not.toMatch(/card|"pan|cvc|cvv/i);
  });
});

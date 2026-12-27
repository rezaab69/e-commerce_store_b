// Notifications end to end (P4-WP10 Verify): HTTP into the API and the worker, with PostgreSQL and
// Valkey in containers. Each event of an order sends exactly one email to each recipient, also when
// it is delivered again or the mail server was away; what comes back to the mailbox is recorded;
// staff preview, test and choose. The harness records what the worker hands to the mail server.
import { createPublicKey, randomUUID } from 'node:crypto';

import { CART_TOKEN_HEADER, NOTIFICATION_TYPES, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { startMailbox, type TestMailbox } from '@sb/testing';
import { Queue } from 'bullmq';
import { ImapFlow } from 'imapflow';
import { Pool } from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';

import {
  type Harness,
  type Merchant,
  type Person,
  startHarness,
} from '../../../test/api-harness.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import { EmailRefusedError } from '../../runtime/email/email.ts';
import { eventDeliveryJob } from '../../runtime/events/subscriber.ts';
import { producerQueueOptions } from '../../runtime/queue/job.ts';
import { CLOCK } from '../../runtime/tokens.ts';
import { MarketingAudience } from '../customers/index.ts';
import { type MailReport, referenceOf } from './domain/mail-report.ts';
import { ImapMailbox } from './infrastructure/imap-mailbox.ts';
import { emailLogOf } from './infrastructure/postgres-notifications.ts';
import { ReturnedEmailProcessor } from './interface/email-jobs.processor.ts';

const { database } = inject('testServices');
/** Where shoppers' answers go. */
const CONTACT = 'hello@mugs.example.com';
const SUBSCRIBER = 'notifications.order_emails';
const EVENTUALLY = { timeout: 20_000, interval: 100 };

type Body = Record<string, unknown>;

let harness: Harness;
let system: Pool;
let store: Merchant;
let fulfiller: Person;
let key: string;
let cash: string;
let variantId: string;

function admin(method: string, path: string, body?: unknown, cookie = store.cookie) {
  return harness.call(method, `/admin/v1/stores/${store.storeId}${path}`, {
    cookie,
    headers: { 'idempotency-key': randomUUID() },
    ...(body === undefined ? {} : { body }),
  });
}

async function made(path: string, body: unknown): Promise<Body> {
  const reply = await admin('POST', path, body);
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

async function shop(method: string, path: string, body?: unknown, token?: string): Promise<Body> {
  const reply = await harness.call(method, `/storefront/v1${path}`, {
    headers: {
      [PUBLISHABLE_KEY_HEADER]: key,
      ...(token === undefined ? {} : { [CART_TOKEN_HEADER]: token }),
    },
    ...(body === undefined ? {} : { body }),
  });
  expect(reply.status, reply.text).toBeLessThan(300);
  return reply.body;
}

function uuid(prefix: Parameters<typeof decodeTypeId>[0], id: string): Uuid {
  const decoded = decodeTypeId(prefix, id);
  if (!decoded.ok) throw new Error(id);
  return decoded.value;
}

interface Bought {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly lineId: string;
  readonly statusToken: string;
}

/** Two mugs of 10.00, with free shipping, to be paid in cash on delivery. */
async function bought(): Promise<Bought> {
  const cart = await shop('POST', '/carts', { lines: [{ variantId, quantity: 2 }] });
  const token = String(cart.token);
  const path = `/carts/${String(cart.id)}`;
  const email = `told-${randomUUID()}@example.com`;
  const shippingAddress = {
    firstName: 'Ada',
    lastName: 'Lovelace',
    address1: 'Hauptstraße 1',
    city: 'Berlin',
    postalCode: '10115',
    countryCode: 'DE',
  };
  await shop('PATCH', path, { email, shippingAddress }, token);
  const rates = await shop('GET', `${path}/shipping-rates`, undefined, token);
  const [rate] = rates.rates as { code: string }[];
  await shop('PUT', `${path}/shipping-rate`, { code: rate?.code }, token);
  const done = await shop('POST', `${path}/complete`, { paymentMethodId: cash }, token);
  const { name, statusToken } = done.order as { name: string; statusToken: string };
  const listed = await admin('GET', `/orders?q=${encodeURIComponent(email)}`);
  const id = String((listed.body.data as { id: string }[])[0]?.id);
  const order = await admin('GET', `/orders/${id}`);
  const lineId = String((order.body.lines as { id: string }[])[0]?.id);
  return { id, name, email, lineId, statusToken };
}

const sentTo = (email: string) => harness.sent.filter(({ to }) => to === email);

/** The log of an order, once every email of it is decided. */
function logOf(order: Bought, emails: number): Promise<Body[]> {
  return vi.waitFor(async () => {
    const { rows } = await system.query<Body>(
      `SELECT id, type, to_email, status, subject, attempts, provider_message_id, error
         FROM tenant.email_messages WHERE related_id = $1 ORDER BY created_at, id`,
      [uuid(ID_PREFIXES.order, order.id)],
    );
    expect(rows.map(({ status }) => status)).toEqual(
      Array.from({ length: emails }, (): unknown => expect.stringMatching(/sent|failed/)),
    );
    return rows;
  }, EVENTUALLY);
}

/** The events of the order are delivered to the subscriber once more, as if it had seen none. */
async function deliverAgain(order: Bought): Promise<number> {
  const { rows } = await system.query<{ id: string; occurred_at: Date }>(
    `SELECT id, occurred_at FROM platform.outbox_events WHERE aggregate_id = $1 AND $2 = ANY(published_to)`,
    [uuid(ID_PREFIXES.order, order.id), SUBSCRIBER],
  );
  const ids = rows.map(({ id }) => id);
  const forgotten = await system.query(
    `DELETE FROM platform.processed_events WHERE consumer = $1 AND event_id = ANY($2)`,
    [SUBSCRIBER, ids],
  );
  expect(forgotten.rowCount).toBe(ids.length);
  const queue = new Queue('events', producerQueueOptions(harness.env, 'sb-test-again'));
  for (const { id, occurred_at: occurredAt } of rows) {
    await queue.add(
      eventDeliveryJob.name,
      { eventId: id, occurredAt: occurredAt.toISOString(), subscriber: SUBSCRIBER, after: null },
      { jobId: `again-${id}` },
    );
  }
  await queue.close();
  await vi.waitFor(async () => {
    const seen = await system.query(
      `SELECT 1 FROM platform.processed_events WHERE consumer = $1 AND event_id = ANY($2)`,
      [SUBSCRIBER, ids],
    );
    expect(seen.rowCount).toBe(ids.length);
  }, EVENTUALLY);
  return ids.length;
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  store = await harness.merchantWithStore('told');
  const general = await admin('GET', '/settings/general');
  const named = await harness.call('PATCH', `/admin/v1/stores/${store.storeId}/settings/general`, {
    cookie: store.cookie,
    headers: { 'if-match': general.headers.get('etag') ?? '' },
    body: { contactEmail: CONTACT },
  });
  expect(named.status, named.text).toBe(200);
  fulfiller = await harness.staff(store, 'order_fulfiller');
  key = String((await made('/publishable-keys', { name: 'Headless' })).key);
  const zone = await made('/shipping/zones', {
    name: 'Germany',
    countries: [{ countryCode: 'DE' }],
  });
  await made(`/shipping/zones/${String(zone.id)}/rates`, {
    name: 'Standard',
    kind: 'flat',
    price: { amount: 0 },
  });
  const method = await made('/payments/providers', {
    provider: 'cash_on_delivery',
    displayName: 'Cash on delivery',
    enabled: true,
  });
  cash = String(method.id);
  const product = await made('/products', {
    title: 'Mug',
    status: 'active',
    variants: [{ price: { amount: 1_000 }, inventoryTracked: false }],
  });
  variantId = String((product.variants as { id: string }[])[0]?.id);
});

afterAll(async () => {
  await system.end();
  await harness.close();
});

beforeEach(() => harness.resetRateLimits());

describe('each event sends exactly one email (P4-WP10 Verify, NTF-001)', () => {
  it('from the order to its refund, also when its events are delivered again', async () => {
    const order = await bought();
    await logOf(order, 2);
    const fulfillments = `/orders/${order.id}/fulfillments`;
    const shipped = await made(fulfillments, {
      lines: [{ lineId: order.lineId, quantity: 1 }],
      trackingCompany: 'DHL',
      trackingNumber: '1Z',
    });
    const [fulfillment] = shipped.fulfillments as { id: string }[];
    await logOf(order, 3);
    const tracked = await admin('PATCH', `${fulfillments}/${String(fulfillment?.id)}`, {
      trackingUrl: 'https://post.example/1Z',
    });
    expect(tracked.status, tracked.text).toBe(200);
    await logOf(order, 4);
    await made(`/orders/${order.id}/mark-paid`, undefined);
    const refunded = await admin('POST', `/orders/${order.id}/refunds`, {
      lines: [],
      amount: { amount: 500 },
      method: 'manual',
      reason: 'other',
      note: 'Between us',
    });
    expect(refunded.status, refunded.text).toBeLessThan(300);
    const log = await logOf(order, 5);

    expect(log.map(({ type }) => type)).toEqual([
      'order_confirmation',
      'staff_new_order',
      'shipping_confirmation',
      'shipping_update',
      'order_refunded',
    ]);
    expect(log.map(({ status, attempts }) => [status, attempts])).toEqual(
      log.map(() => ['sent', 1]),
    );
    const subjects = sentTo(order.email).map(({ subject }) => subject);
    expect(subjects).toEqual([
      `Order ${order.name} confirmed`,
      `A part of your order ${order.name} is on its way`,
      `New tracking details for your order ${order.name}`,
      `A refund for your order ${order.name}`,
    ]);

    // At least: one delivery of the relay and the retry of a worker that stopped.
    expect(await deliverAgain(order)).toBeGreaterThanOrEqual(4);
    expect(await logOf(order, 5)).toEqual(log);
    expect(sentTo(order.email)).toHaveLength(4);
  });

  it('of a cancelled order too', async () => {
    const order = await bought();
    await logOf(order, 2);
    const cancelled = await admin('POST', `/orders/${order.id}/cancel`, {
      reason: 'out_of_stock',
      restock: true,
    });
    expect(cancelled.status, cancelled.text).toBe(200);
    await logOf(order, 3);

    const [, email] = sentTo(order.email);
    expect(email?.subject).toBe(`Your order ${order.name} was cancelled`);
    expect(email?.text).toContain('it can no longer be delivered');
    // Nothing was paid, so nothing is given back.
    expect(email?.text).not.toContain('given back');
  });

  it('that leads the shopper to the order, under the store’s name', async () => {
    const order = await bought();
    await logOf(order, 2);
    const [email] = sentTo(order.email);

    expect(email).toMatchObject({ fromName: store.storeName, replyTo: CONTACT });
    expect(email?.text).toContain(`/orders/${order.statusToken}`);
    expect(email?.text).toContain('Payment: Cash on delivery');
    const page = await shop('GET', `/orders/${order.statusToken}`);
    expect(page).toMatchObject({ name: order.name });
  });
});

describe('a mail server that does not take an email (P4.10.3, P4.10.4)', () => {
  it('is asked again, and the email is sent once', async () => {
    harness.emailFailures.push(new Error('ECONNREFUSED'));
    const order = await bought();
    const log = await logOf(order, 2);

    expect(log.map(({ status }) => status)).toEqual(['sent', 'sent']);
    expect(log.map(({ attempts }) => attempts).sort()).toEqual([1, 2]);
    expect(sentTo(order.email)).toHaveLength(1);
  }, 40_000);

  it('is not asked again for an address it refuses', async () => {
    const refusal = '550 5.1.1 no such user';
    harness.emailFailures.push(new EmailRefusedError(refusal), new EmailRefusedError(refusal));
    const order = await bought();
    const log = await logOf(order, 2);

    expect(log).toMatchObject([
      { status: 'failed', error: refusal, attempts: 1 },
      { status: 'failed', error: refusal, attempts: 1 },
    ]);
    const listed = await admin(
      'GET',
      '/notifications/messages?status=failed&type=order_confirmation',
    );
    expect(listed.body.data).toMatchObject([
      { to: order.email, status: 'failed', error: refusal, orderId: order.id, test: false },
    ]);
  });
});

describe('returned email (P4.10.4)', () => {
  let mailbox: TestMailbox;

  beforeAll(async () => {
    mailbox = await startMailbox();
  });
  afterAll(() => mailbox.stop());

  /** As a mail server writes it. */
  function reportOf(kind: MailReport['kind'], status: string, reference: string): string {
    const feedback = kind === 'feedback';
    return [
      'From: MAILER-DAEMON@mail.example.com',
      'To: bounces@example.com',
      'Subject: Undelivered Mail Returned to Sender',
      'MIME-Version: 1.0',
      `Content-Type: multipart/report; report-type=${feedback ? 'feedback-report' : 'delivery-status'}; boundary="b"`,
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Your message could not be delivered.',
      '--b',
      `Content-Type: message/${feedback ? 'feedback-report' : 'delivery-status'}`,
      '',
      status,
      '',
      '--b',
      `Content-Type: ${feedback ? 'message/rfc822' : 'text/rfc822-headers'}`,
      '',
      'From: Mugs <no-reply@example.com>',
      `Message-ID: <${reference}@example.com>`,
      'Subject: Order',
      'Content-Type: text/plain',
      '',
      'Thank you',
      '--b--',
      '',
    ].join('\r\n');
  }

  async function withMailbox<T>(use: (client: ImapFlow) => Promise<T>): Promise<T> {
    const url = new URL(mailbox.url('bounces'));
    const client = new ImapFlow({
      host: url.hostname,
      port: Number(url.port),
      secure: false,
      auth: { user: url.username, pass: url.password },
      logger: false,
    });
    await client.connect();
    try {
      return await use(client);
    } finally {
      await client.logout();
    }
  }

  it('marks the emails it names, and what is not understood waits for a person', async () => {
    const [bounced, complained] = [await bought(), await bought()];
    const referenceIn = async (order: Bought) => {
      const [email] = await logOf(order, 2);
      return referenceOf(store.storeUuid, email?.id as Uuid);
    };
    const failed = 'Reporting-MTA: dns; mail.example.com\r\n\r\nAction: failed\r\nStatus: 5.1.1';
    await withMailbox(async (client) => {
      for (const message of [
        reportOf('delivery', failed, await referenceIn(bounced)),
        reportOf('feedback', 'Feedback-Type: abuse\r\nVersion: 1', await referenceIn(complained)),
        reportOf('delivery', failed, 'somebody-elses'),
        'From: ada@example.com\r\nSubject: Where is my order?\r\n\r\nHello\r\n',
      ]) {
        await client.append('INBOX', message);
      }
    });
    const units = harness.api.get(UnitOfWork, { strict: false });
    const processor = new ReturnedEmailProcessor(
      new ImapMailbox(mailbox.url('bounces')),
      emailLogOf(units),
      units,
      harness.api.get(CLOCK, { strict: false }),
      pino({ level: 'silent' }),
      { count: () => undefined },
      (email) => harness.api.get(MarketingAudience, { strict: false }).complained(email),
    );
    await system.query(
      `UPDATE tenant.customers
          SET accepts_email_marketing = true, marketing_consent_source = 'checkout',
              marketing_consent_at = now()
        WHERE email = ANY($1::citext[])`,
      [[bounced, complained].map(({ email }) => email)],
    );

    expect(await processor.process({}, { jobId: '1' })).toEqual({ read: 4, returned: 2 });
    // Read ones are not read again.
    expect(await processor.process({}, { jobId: '2' })).toEqual({ read: 0, returned: 0 });

    const statuses = await system.query<Body>(
      `SELECT status, error FROM tenant.email_messages
        WHERE related_id = ANY($1::uuid[]) AND type = 'order_confirmation'
        ORDER BY array_position($1::uuid[], related_id)`,
      [[bounced, complained].map(({ id }) => uuid(ID_PREFIXES.order, id))],
    );
    expect(statuses.rows).toEqual([
      { status: 'bounced', error: '5.1.1' },
      { status: 'complained', error: null },
    ]);
    const consents = await system.query<Body>(
      `SELECT accepts_email_marketing AS given, marketing_consent_source AS source
         FROM tenant.customers WHERE email = ANY($1::citext[])
        ORDER BY array_position($1::citext[], email)`,
      [[bounced, complained].map(({ email }) => email)],
    );
    expect(consents.rows).toEqual([
      { given: true, source: 'checkout' },
      { given: false, source: 'complaint' },
    ]);
    const left = await withMailbox(async (client) => {
      const lock = await client.getMailboxLock('INBOX');
      try {
        return await client.search({ all: true });
      } finally {
        lock.release();
      }
    });
    expect(left).toHaveLength(2);
  }, 60_000);
});

describe('the store’s own address (NTF-003, P7.8.4)', () => {
  it('signs the emails to shoppers once its record was found, and no other', async () => {
    const set = await admin('PUT', '/sender-address', { address: 'Hello@Lamps.example' });
    const { record } = set.body as { record: { name: string; value: string } };
    expect(set.body).toMatchObject({ address: 'hello@lamps.example', status: 'pending' });
    // The private half is in no answer.
    expect(set.text).not.toContain('PRIVATE');

    const before = await bought();
    await logOf(before, 2);
    expect(sentTo(before.email)[0]?.sender).toBeUndefined();

    // As the worker records it, which no DNS server answers here.
    await system.query(
      `UPDATE tenant.sender_domains SET status = 'verified', problem = NULL, verified_at = now()
        WHERE store_id = $1`,
      [store.storeUuid],
    );
    const after = await bought();
    await logOf(after, 2);
    const sender = sentTo(after.email)[0]?.sender;
    expect(sender).toMatchObject({ address: 'hello@lamps.example', domain: 'lamps.example' });
    expect(record.name).toBe(`${sender?.selector ?? ''}._domainkey.lamps.example`);
    const publicKey = createPublicKey(sender?.privateKey ?? '')
      .export({ type: 'spki', format: 'der' })
      .toString('base64');
    expect(record.value).toBe(`v=DKIM1; k=rsa; p=${publicKey}`);
    for (const { sender: used, to } of harness.sent) {
      if (to !== after.email) expect(used).toBeUndefined();
    }

    expect((await admin('DELETE', '/sender-address')).status).toBe(204);
    expect((await admin('GET', '/sender-address')).body).toEqual({ sender: null });
  });
});

describe('staff (P4.10.5)', () => {
  it('see what each email looks like, and send one to themselves', async () => {
    const templates = await admin('GET', '/notifications/templates');
    expect(templates.body.data).toHaveLength(NOTIFICATION_TYPES.length);
    const preview = await admin('GET', '/notifications/templates/order_confirmation/preview');
    expect(preview.body).toMatchObject({
      from: store.storeName,
      replyTo: CONTACT,
      subject: 'Order #1001 confirmed',
    });

    const before = sentTo(store.email).length;
    const test = await admin('POST', '/notifications/templates/order_refunded/test');
    expect(test.body).toMatchObject({ to: store.email, test: true, orderId: null });
    await vi.waitFor(() => {
      expect(sentTo(store.email)).toHaveLength(before + 1);
    }, EVENTUALLY);
    expect(sentTo(store.email).at(-1)?.subject).toBe('[Test] A refund for your order #1001');
  });

  it('are sent under the name the store chose', async () => {
    const path = '/settings/notifications';
    const read = await admin('GET', path);
    expect(read.body).toMatchObject({ senderName: '' });
    const changed = await harness.call('PATCH', `/admin/v1/stores/${store.storeId}${path}`, {
      cookie: store.cookie,
      headers: { 'if-match': read.headers.get('etag') ?? '' },
      body: { senderName: 'The mug people' },
    });
    expect(changed.status, changed.text).toBe(200);
    const order = await bought();
    await logOf(order, 2);

    expect(sentTo(order.email)[0]?.fromName).toBe('The mug people');
  });

  it('are written in the store’s own words, with its own look (NTF-002, P6.6.1, P6.6.2)', async () => {
    // The store sells in German, which the platform has no words of its own for.
    const path = '/notifications/templates/order_confirmation/locales/de';
    const url = `/admin/v1/stores/${store.storeId}${path}`;
    const read = await admin('GET', path);
    expect(read.body).toMatchObject({
      isCustomized: false,
      subject: 'Order {{order_name}} confirmed',
      version: 1,
    });
    const words = {
      subject: 'Thanks {{customer_name}}: {{order_name}}',
      title: 'Merci',
      body: 'We are packing <b>{{order_name}}</b>.',
    };
    const save = (body: unknown, version: string) =>
      harness.call('PUT', url, { cookie: store.cookie, headers: { 'if-match': version }, body });
    const refused = await save({ ...words, subject: '{{code}}' }, '"1"');
    expect(refused.status).toBe(422);
    expect(refused.body).toMatchObject({
      errors: [{ path: 'subject', code: 'unknown_variable' }],
    });
    // A header cannot be added: a line break in a subject is refused before anything reads it.
    expect((await save({ ...words, subject: 'Hi\r\nBcc: x@y.example' }, '"1"')).status).toBe(422);
    const saved = await save(words, '"1"');
    expect(saved.status, saved.text).toBe(200);
    expect(saved.body).toMatchObject({ ...words, isCustomized: true, version: 2 });
    expect((await save(words, '"1"')).status).toBe(412);

    const settings = `/admin/v1/stores/${store.storeId}/settings/notifications`;
    const current = await harness.call('GET', settings, { cookie: store.cookie });
    const look = await harness.call('PATCH', settings, {
      cookie: store.cookie,
      headers: { 'if-match': current.headers.get('etag') ?? '' },
      body: { color: '#FFE08A', footer: 'Mugs Ltd\n12 Kiln Lane' },
    });
    expect(look.body).toMatchObject({ color: '#ffe08a', logoId: null });

    const order = await bought();
    await logOf(order, 2);
    const [email] = sentTo(order.email);
    expect(email?.subject).toBe(`Thanks Ada Lovelace: ${order.name}`);
    expect(email?.html).toContain(`&lt;b&gt;${order.name}&lt;/b&gt;`);
    expect(email?.html).toContain('Mugs Ltd<br>12 Kiln Lane');
    expect(email?.html).toContain('#ffe08a');

    const restored = await harness.call('DELETE', url, { cookie: store.cookie });
    expect(restored.body).toMatchObject({ isCustomized: false, version: 1 });
  });

  it('choose for themselves whether they are told of new orders', async () => {
    const path = '/notifications/preferences';
    expect((await admin('GET', path)).body).toEqual({ newOrder: true, lowStock: true });
    expect((await admin('GET', path, undefined, fulfiller.cookie)).body).toEqual({
      newOrder: false,
      lowStock: false,
    });
    await admin('PUT', path, { newOrder: true }, fulfiller.cookie);
    await admin('PUT', path, { newOrder: false });
    const order = await bought();
    const log = await logOf(order, 2);

    expect(log.map(({ to_email: to }) => to)).toEqual([order.email, fulfiller.email]);
    const email = sentTo(fulfiller.email).at(-1);
    expect(email?.subject).toBe(`New order ${order.name}: €20.00`);
    expect(email?.text).toContain(`/stores/${store.storeId}/orders/${order.id}`);
    expect(email?.text).not.toContain(order.statusToken);
  });
});

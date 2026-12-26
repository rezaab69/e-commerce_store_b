import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { EmailRefusedError } from '../../../runtime/email/email.ts';
import {
  LOOK,
  noticeOf,
  notificationTestbed,
  NOW,
  ORDER,
  person,
  REFUND,
  SHIPMENT,
  STORE,
} from '../test-support/testbed.ts';
import type { NotificationType } from '../domain/notification.ts';
import { DeliverEmails } from './delivering.ts';

const EMAIL = '0193a9c4-1a2b-7c3d-8e4f-0000000000f1' as Uuid;
const CODE = '0193a9c4-1a2b-7c3d-8e4f-0000000000f2' as Uuid;

function delivering() {
  const bed = notificationTestbed();
  const codes = new Map([[CODE, { email: 'ada@example.com', code: '012345', locale: null }]]);
  const deliver = new DeliverEmails({
    ...bed.deps,
    provider: bed.provider,
    orders: { find: () => Promise.resolve(bed.store.notice) },
    codes: { issue: (id) => Promise.resolve(codes.get(id) ?? null) },
    messages: { find: () => Promise.resolve(bed.store.message) },
    adminUrl: 'https://admin.example.com',
  });
  const store = { storeId: STORE, inStore: bed.inStore };
  return {
    ...bed,
    codes,
    log: bed.log,
    add: (type: NotificationType, detailId: Uuid | null = null, toEmail = 'ada@example.com') =>
      bed.log.add(
        {
          id: EMAIL,
          type,
          isTest: false,
          toEmail,
          related: {
            type: type === 'staff_contact_message' ? 'form_submission' : 'order',
            id: ORDER,
          },
          detailId,
          dedupeKey: 'key',
        },
        NOW,
      ),
    send: (last = false) => deliver.deliver(store, EMAIL, last),
    sendCode: (last = false) => deliver.deliverCode(store, CODE, last),
  };
}

describe('sending an email of the log (P4.10.1, P4.10.3)', () => {
  it('happens outside every transaction, under the store’s name, and is recorded', async () => {
    const { add, send, sent, log } = delivering();
    await add('order_confirmation');

    expect(await send()).toEqual({ kind: 'sent' });
    expect(sent).toMatchObject([
      {
        to: 'ada@example.com',
        subject: 'Order #1001 confirmed',
        fromName: 'Lamps <& Co>',
        replyTo: 'hello@lamps.example.com',
        reference: '0193a9c41a2b7c3d8e4f0000000000a1.0193a9c41a2b7c3d8e4f0000000000f1',
        inTransaction: false,
      },
    ]);
    expect(sent[0]?.html).toContain('https://lamps.example.com/orders/status-token');
    expect(log.rows).toMatchObject([
      { status: 'sent', subject: 'Order #1001 confirmed', attempts: 1, leasedUntil: null },
    ]);
  });

  it('happens once, whatever the queue does', async () => {
    const { add, send, sent } = delivering();
    await add('order_confirmation');
    await send();

    expect(await send()).toEqual({ kind: 'skipped' });
    expect(sent).toHaveLength(1);
  });

  it('is left to the worker that holds it, until its time is up', async () => {
    const { add, send, sent, log, clock } = delivering();
    await add('order_confirmation');
    const until = new Date(NOW.getTime() + 120_000);
    await log.claim({ id: EMAIL }, NOW, until);

    expect(await send()).toEqual({ kind: 'busy', until });
    expect(sent).toEqual([]);
    clock.advance(121_000);
    expect(await send()).toEqual({ kind: 'sent' });
  });

  it('is tried again when the mail server is away, and given up at the last attempt', async () => {
    const { add, send, failures, log, sent } = delivering();
    await add('order_confirmation');
    failures.push(new Error('ECONNREFUSED'), new Error('ECONNREFUSED'));

    await expect(send()).rejects.toThrow('ECONNREFUSED');
    expect(log.rows).toMatchObject([{ status: 'queued', leasedUntil: null }]);
    await expect(send(true)).rejects.toThrow('ECONNREFUSED');
    expect(log.rows).toMatchObject([{ status: 'failed' }]);
    // Somebody retries the dead letter.
    expect(await send()).toEqual({ kind: 'sent' });
    expect(sent).toHaveLength(1);
  });

  it('is not tried again when the address is refused, whose reason is kept', async () => {
    const { add, send, failures, log } = delivering();
    await add('order_confirmation');
    failures.push(new EmailRefusedError(`550 no such user ${'x'.repeat(600)}`));

    expect(await send()).toEqual({ kind: 'refused' });
    expect(log.rows[0]).toMatchObject({ status: 'failed' });
    expect(log.rows[0]?.error).toMatch(/^550 no such user/);
    expect(log.rows[0]?.error).toHaveLength(500);
  });

  it('waits for an email whose unit of work has not committed', async () => {
    expect(await delivering().send()).toEqual({ kind: 'missing' });
  });

  it.each([
    ['shipping_confirmation', SHIPMENT, 'Your order #1001 is on its way'],
    ['shipping_update', SHIPMENT, 'New tracking details for your order #1001'],
    ['order_refunded', REFUND, 'A refund for your order #1001'],
    ['order_cancelled', null, 'Your order #1001 was cancelled'],
  ] as const)('tells a shopper of %s', async (type, detailId, subject) => {
    const { add, send, sent } = delivering();
    await add(type, detailId);

    expect(await send()).toEqual({ kind: 'sent' });
    expect(sent[0]?.subject).toBe(subject);
  });

  it('is under the sender name the store chose', async () => {
    const { add, send, sent, store } = delivering();
    store.senderName = 'The lamp people';
    store.contactEmail = '';
    await add('order_confirmation');
    await send();

    expect(sent[0]).toMatchObject({ fromName: 'The lamp people', replyTo: undefined });
  });

  it('leads staff to the order in the admin, while they may see it', async () => {
    const { add, send, sent, store } = delivering();
    store.staff = [person('bob@example.com')];
    await add('staff_new_order', null, 'bob@example.com');

    expect(await send()).toEqual({ kind: 'sent' });
    expect(sent[0]?.replyTo).toBeUndefined();
    expect(sent[0]?.text).toMatch(
      /https:\/\/admin\.example\.com\/stores\/store_\w+\/orders\/ord_\w+/,
    );
    expect(sent[0]?.text).not.toContain('status-token');
  });

  it.each([
    ['the order is gone', { notice: null }, 'order_confirmation' as const],
    ['the store is gone', { look: null }, 'order_confirmation' as const],
    ['the shipment is gone', { notice: noticeOf() }, 'shipping_update' as const],
    ['they left the store', { staff: [] }, 'staff_new_order' as const],
  ])('is given up when %s', async (_why, changes, type) => {
    const { add, send, sent, store, log } = delivering();
    Object.assign(store, changes);
    await add(type);

    expect(await send()).toEqual({ kind: 'skipped' });
    expect(sent).toEqual([]);
    expect(log.rows).toMatchObject([{ status: 'failed', error: null }]);
  });
});

describe('the email with a shopper’s message (CNT-006)', () => {
  it('is answered to the shopper, and its text is escaped', async () => {
    const { add, send, sent, store } = delivering();
    store.message = {
      name: '<b>Eve</b>',
      email: 'eve@example.com',
      message: 'Hi <script>alert(1)</script>\nBye',
    };
    await add('staff_contact_message', null, 'hello@lamps.example.com');

    expect(await send()).toEqual({ kind: 'sent' });
    expect(sent[0]).toMatchObject({ to: 'hello@lamps.example.com', replyTo: 'eve@example.com' });
    expect(sent[0]?.html).not.toContain('<script>');
    expect(sent[0]?.html).toContain('Hi &lt;script&gt;');
  });

  it('is given up once the message was deleted', async () => {
    const { add, send, sent, store } = delivering();
    store.message = null;
    await add('staff_contact_message');
    expect(await send()).toEqual({ kind: 'skipped' });
    expect(sent).toEqual([]);
  });
});

describe('the email with a sign-in code (IDN-013)', () => {
  it('has the code, escapes the store’s name, and leaves no code in the log', async () => {
    const { sendCode, sent, log } = delivering();

    expect(await sendCode()).toEqual({ kind: 'sent' });
    expect(sent).toMatchObject([
      {
        to: 'ada@example.com',
        subject: '012345 is your sign-in code for Lamps <& Co>',
        inTransaction: false,
      },
    ]);
    expect(sent[0]?.html).toContain('Lamps &lt;&amp; Co&gt;');
    expect(sent[0]?.text).toContain('012345');
    expect(log.rows).toMatchObject([
      { type: 'sign_in_code', status: 'sent', subject: 'Your sign-in code' },
    ]);
    expect(JSON.stringify(log.rows)).not.toContain('012345');
  });

  it('is sent once', async () => {
    const { sendCode, sent } = delivering();
    await sendCode();

    expect(await sendCode()).toEqual({ kind: 'skipped' });
    expect(sent).toHaveLength(1);
  });

  it('is sent by a later attempt when the mail server was away', async () => {
    const { sendCode, failures, sent, log } = delivering();
    failures.push(new Error('ETIMEDOUT'));

    await expect(sendCode()).rejects.toThrow('ETIMEDOUT');
    expect(await sendCode()).toEqual({ kind: 'sent' });
    expect(sent).toHaveLength(1);
    expect(log.rows).toHaveLength(1);
  });

  it('is not sent for a request or a store that is gone', async () => {
    const { sendCode, codes, store, sent, log } = delivering();
    store.look = null;
    expect(await sendCode()).toEqual({ kind: 'skipped' });
    codes.clear();
    store.look = LOOK;
    expect(await sendCode()).toEqual({ kind: 'skipped' });
    expect(sent).toEqual([]);
    expect(log.rows).toEqual([]);
  });
});

import type { Uuid } from '@sb/core';
import { pino } from 'pino';
import { describe, expect, it, vi } from 'vitest';

import type { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import type { JobContext } from '../../../runtime/queue/worker-host.ts';
import type { DeliverEmails, DeliveryOutcome } from '../application/delivering.ts';
import { RETENTION_BATCH } from '../application/managing.ts';
import { type MailReport, referenceOf } from '../domain/mail-report.ts';
import { NOTIFICATION_ATTEMPTS } from '../infrastructure/notification-jobs.ts';
import { notificationTestbed, NOW, STORE } from '../test-support/testbed.ts';
import {
  EmailLogCleanupProcessor,
  EmailLogCleanupScheduleProcessor,
  NotificationProcessor,
  ReturnedEmailProcessor,
  SenderLookProcessor,
  SignInCodeEmailProcessor,
} from './email-jobs.processor.ts';

const EMAIL = '0193a9c4-1a2b-7c3d-8e4f-0000000000f1' as Uuid;

class Later extends Error {}

function jobContext(changes: Partial<JobContext> = {}): JobContext {
  return {
    jobId: '1',
    attempt: 1,
    deferrals: 0,
    retryLater: (delayMs: number) => {
      throw new Later(String(delayMs));
    },
    ...changes,
  };
}

const units = {
  run: <T>(_context: unknown, fn: () => Promise<T>): Promise<T> => fn(),
} as unknown as UnitOfWork;

function jobs(outcome: DeliveryOutcome) {
  const { clock } = notificationTestbed();
  const deliver = vi.fn(() => Promise.resolve(outcome));
  const deliverCode = vi.fn(() => Promise.resolve(outcome));
  const both = { deliver, deliverCode } as unknown as DeliverEmails;
  const [email, code] = [
    new NotificationProcessor(both, units, clock),
    new SignInCodeEmailProcessor(both, units, clock),
  ];
  return {
    deliver,
    sendEmail: (context: JobContext) =>
      email.process({ storeId: STORE, data: { emailId: EMAIL } }, context),
    sendCode: (context: JobContext) =>
      code.process({ storeId: STORE, data: { codeId: EMAIL } }, context),
  };
}

describe('the job of an email', () => {
  it('says when its attempt is the last', async () => {
    const { deliver, sendEmail } = jobs({ kind: 'sent' });

    expect(await sendEmail(jobContext())).toEqual({ outcome: 'sent' });
    await sendEmail(jobContext({ attempt: NOTIFICATION_ATTEMPTS }));

    expect(deliver.mock.calls.map((call: unknown[]) => call.slice(1))).toEqual([
      [EMAIL, false],
      [EMAIL, true],
    ]);
  });

  it('waits for the unit of work that logs the email, but not for ever', async () => {
    const { sendEmail } = jobs({ kind: 'missing' });

    await expect(sendEmail(jobContext())).rejects.toThrow(Later);
    expect(await sendEmail(jobContext({ deferrals: 5 }))).toEqual({ outcome: 'missing' });
  });

  it('comes back when the worker that holds the email should be done', async () => {
    const { sendEmail, sendCode } = jobs({
      kind: 'busy',
      until: new Date(NOW.getTime() + 90_000),
    });

    await expect(sendEmail(jobContext())).rejects.toThrow('90000');
    await expect(sendCode(jobContext())).rejects.toThrow('90000');
  });
});

describe('returned email (P4.10.4)', () => {
  const report = (id: Uuid, status = 'Action: failed\nStatus: 5.1.1'): MailReport => ({
    kind: 'delivery',
    status,
    original: `Message-ID: <${referenceOf(STORE, id)}@example.com>`,
  });

  it('marks the emails it names, and leaves the rest in the mailbox', async () => {
    const { log, clock, counted, measures } = notificationTestbed();
    const endMarketing = vi.fn(() => Promise.resolve());
    const added = { type: 'order_confirmation', isTest: false, toEmail: 'a@example.com' } as const;
    await log.add({ ...added, id: EMAIL, related: null, detailId: null, dedupeKey: 'k' }, NOW);
    const understood: boolean[] = [];
    const reports = [report(EMAIL), report(STORE), report(EMAIL, 'Action: delayed')];
    const processor = new ReturnedEmailProcessor(
      {
        read: async (handle) => {
          for (const each of reports) understood.push(await handle(each));
          return reports.length;
        },
      },
      () => log,
      units,
      clock,
      pino({ level: 'silent' }),
      measures,
      endMarketing,
    );

    expect(await processor.process({}, { jobId: '1' })).toEqual({ read: 3, returned: 1 });
    expect(understood).toEqual([true, false, true]);
    expect(log.rows).toMatchObject([{ status: 'bounced', error: '5.1.1' }]);
    expect(counted).toEqual(['bounced']);
    expect(endMarketing).not.toHaveBeenCalled();
  });

  it('ends the marketing of whoever calls an email spam (P7.8.4)', async () => {
    const { log, clock, counted, measures } = notificationTestbed();
    const endMarketing = vi.fn(() => Promise.resolve());
    await log.add(
      {
        id: EMAIL,
        type: 'abandoned_checkout',
        isTest: false,
        toEmail: 'a@example.com',
        related: null,
        detailId: null,
        dedupeKey: 'k',
      },
      NOW,
    );
    const complaint = { ...report(EMAIL, 'Feedback-Type: abuse'), kind: 'feedback' } as const;
    const processor = new ReturnedEmailProcessor(
      { read: async (handle) => Number(await handle(complaint)) },
      () => log,
      units,
      clock,
      pino({ level: 'silent' }),
      measures,
      endMarketing,
    );
    expect(await processor.process({}, { jobId: '1' })).toEqual({ read: 1, returned: 1 });
    expect(endMarketing).toHaveBeenCalledExactlyOnceWith('a@example.com');
    expect(counted).toEqual(['complained']);
  });

  it('is not looked for without a mailbox', async () => {
    const { log, clock, measures } = notificationTestbed();
    const endMarketing = vi.fn(() => Promise.resolve());
    const none = new ReturnedEmailProcessor(
      null,
      () => log,
      units,
      clock,
      pino({ level: 'silent' }),
      measures,
      endMarketing,
    );

    expect(await none.process({}, { jobId: '1' })).toEqual({ read: 0, returned: 0 });
  });
});

describe('the nightly deletion', () => {
  it('deletes in batches until one is not full', async () => {
    const batches = [RETENTION_BATCH, 3];
    let messagesDeleted = 0;
    const looked = vi.fn(() => Promise.resolve({ status: 'gone' as const, next: null }));
    const processor = new EmailLogCleanupProcessor(
      { deleteOld: () => Promise.resolve(batches.shift() ?? 0) },
      // The contact form's, once.
      { deleteOld: () => Promise.resolve((messagesDeleted += 1)) },
      { run: looked },
      units,
    );

    expect(await processor.process({ storeId: STORE, data: {} }, jobContext())).toEqual({
      batches: 2,
    });
    expect(messagesDeleted).toBe(1);
    expect(looked).toHaveBeenCalledTimes(1);
  });

  it('is not what waits for a sender address: the look itself comes again (P7.8.4)', async () => {
    const nexts = [60_000, null];
    const look = {
      run: () => Promise.resolve({ status: 'pending' as const, next: nexts.shift() ?? null }),
    };
    const processor = new SenderLookProcessor(look, units);
    const asked = { storeId: STORE, data: { senderId: EMAIL } };
    await expect(processor.process(asked, jobContext())).rejects.toThrow('60000');
    expect(await processor.process(asked, jobContext())).toEqual({ status: 'pending' });
  });

  it('starts one job for each store and day', async () => {
    const added: unknown[] = [];
    const processor = new EmailLogCleanupScheduleProcessor(
      { storeIdsAfter: () => Promise.resolve([STORE]) },
      {
        name: 'scheduled',
        add: (_name, data, options) => {
          added.push([data, options?.jobId]);
          return Promise.resolve({ id: '1' });
        },
      },
      notificationTestbed().clock,
    );

    expect(await processor.process({}, { jobId: '9' })).toEqual({ stores: 1 });
    expect(added).toEqual([
      [{ storeId: STORE, data: {} }, `email-log-cleanup-${STORE}-2026-12-22`],
    ]);
  });
});

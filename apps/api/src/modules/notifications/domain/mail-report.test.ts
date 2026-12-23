import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { type MailReport, readReport, referenceOf } from './mail-report.ts';

const storeId = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
const messageId = '0193a9c4-1a2b-7c3d-8e4f-0000000000b2' as Uuid;
const reference = referenceOf(storeId, messageId);

const failed: MailReport = {
  kind: 'delivery',
  status: [
    'Reporting-MTA: dns; mail.example.com',
    '',
    'Final-Recipient: rfc822; ada@example.com',
    'Action: failed',
    'Status: 5.1.1',
    'Diagnostic-Code: smtp; 550 5.1.1 <ada@example.com>',
    '  no such user',
    '',
  ].join('\r\n'),
  original: [
    'From: Lamps <no-reply@example.com>',
    `Message-ID: <${reference}@example.com>`,
    'Subject: Order #1001',
    '',
    'Message-ID: <somebody@else>',
  ].join('\r\n'),
};

describe('a report of a mail server (P4.10.4)', () => {
  it('names the email that came back, and why', () => {
    expect(readReport(failed)).toEqual({
      kind: 'returned',
      mail: {
        storeId,
        messageId,
        status: 'bounced',
        error: 'smtp; 550 5.1.1 <ada@example.com> no such user',
      },
    });
  });

  it('is no bounce while the email may still arrive', () => {
    const status = failed.status.replace('Action: failed', 'Action: delayed');

    expect(readReport({ ...failed, status })).toEqual({ kind: 'ignored' });
  });

  it('may be a complaint about spam, or its withdrawal', () => {
    const feedback = { ...failed, kind: 'feedback' as const };

    expect(readReport({ ...feedback, status: 'Feedback-Type: abuse\nVersion: 1' })).toMatchObject({
      kind: 'returned',
      mail: { status: 'complained', error: null },
    });
    expect(readReport({ ...feedback, status: 'Feedback-Type: not-spam' })).toEqual({
      kind: 'ignored',
    });
  });

  it.each([
    ['of no email of ours', { original: 'Message-ID: <CAF+abc@mail.example.org>' }],
    ['without the original', { original: '' }],
    ['with half a reference', { original: `Message-ID: <${reference.slice(0, 40)}@example.com>` }],
    ['that says nothing', { status: 'hello' }],
  ])('%s is left to a person', (_what, changes) => {
    expect(readReport({ ...failed, ...changes })).toEqual({ kind: 'unknown' });
  });
});

import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { EmailMessage } from '../../../runtime/email/email.ts';
import { STORE_NOTICES } from '../application/notices.ts';
import { adminStoreLinks, LocalizedStoreNoticeSender } from './store-notice-emails.ts';

const storeId = '0190f8a4-3b2c-7d6e-8f00-00000000000a' as Uuid;

describe('LocalizedStoreNoticeSender (P7.3.2)', () => {
  it.each(STORE_NOTICES)('writes %s with the store, a date and one thing to do', async (kind) => {
    const sent: EmailMessage[] = [];
    const sender = new LocalizedStoreNoticeSender({
      name: 'recorder',
      send: (message) => {
        sent.push(message);
        return Promise.resolve('<recorded@example.com>');
      },
      close: () => undefined,
    });

    await sender.send({
      kind,
      to: 'ada@example.com',
      locale: 'en',
      storeName: 'Northwind <Lamps>',
      plan: 'Growth',
      webhook: { name: 'ERP', host: 'erp.example.com' },
      // The next day where the store is.
      date: new Date('2027-01-10T23:30:00.000Z'),
      timezone: 'Asia/Tehran',
      link: adminStoreLinks('https://admin.example.com/').plan(storeId),
    });

    const [message] = sent;
    expect(message?.subject).toContain('Northwind <Lamps>');
    expect(message?.html).toContain('Northwind &lt;Lamps&gt;');
    expect(message?.text).toMatch(
      /https:\/\/admin\.example\.com\/stores\/store_\w+\/settings\/plan/,
    );
    expect(message?.text).not.toMatch(/[{}]/);
    if (kind === 'webhook_off') expect(message?.text).toContain('erp.example.com');
    if (kind !== 'stopped') expect(message?.text).toContain('January 11, 2027');
  });
});

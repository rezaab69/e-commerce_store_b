import { MESSAGES } from '@sb/i18n';
import { pseudoLocalize } from '@sb/i18n/pseudo';
import { describe, expect, it } from 'vitest';

import type { Notification } from './notification.ts';
import { NOTIFICATIONS, type NotificationType } from '../domain/notification.ts';
import { sampleNotification } from './sample.ts';
import { LOOK } from '../test-support/testbed.ts';
import { type EmailLanguage, emailLanguage, writeEmail } from './rendering.ts';

const TYPES = Object.keys(NOTIFICATIONS) as NotificationType[];
const LTR = emailLanguage('en');
const RTL: EmailLanguage = {
  locale: 'ar-XB',
  messages: pseudoLocalize(MESSAGES.en, 'ar-XB'),
};
const look = {
  ...LOOK,
  logo: { url: 'https://media.example.com/logo.png', width: 200, height: 50 },
};

type About<T extends NotificationType> = Notification & { readonly type: T };

function sample<T extends NotificationType>(type: T): About<T> {
  // Verified boundary: the sample of a type is of that type.
  return sampleNotification(type, LOOK) as About<T>;
}

describe('the emails of a store (NTF-001)', () => {
  it.each(TYPES)('%s reads from left to right', (type) => {
    const email = writeEmail(sampleNotification(type, look), look, LTR);

    expect(email.html).toContain('dir="ltr"');
    expect(email).toMatchSnapshot();
  });

  it.each(TYPES)('%s reads from right to left', (type) => {
    const email = writeEmail(sampleNotification(type, look), look, RTL);

    expect(email.html).toContain('<html lang="ar-XB" dir="rtl">');
    expect(email).toMatchSnapshot();
  });

  it('fall back to English in a language without a catalog', () => {
    expect(emailLanguage('de')).toEqual(emailLanguage('en'));
    expect(emailLanguage('fa-IR').locale).toBe('fa');
  });

  it('say that they are a test', () => {
    const { subject } = writeEmail(sample('order_confirmation'), LOOK, LTR, { test: true });

    expect(subject).toBe('[Test] Order #1001 confirmed');
  });

  it('never carry markup of a shopper or of staff', () => {
    const about = sample('staff_new_order');
    const { html } = writeEmail(
      { ...about, order: { ...about.order, note: '<img src=x onerror=alert(1)>\nThanks' } },
      LOOK,
      LTR,
    );

    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('tell how to pay an order that is not paid', () => {
    const about = sample('order_confirmation');
    const order = {
      ...about.order,
      financialStatus: 'pending' as const,
      payment: { method: 'bank_transfer' as const, name: 'Bank transfer', instructions: 'IBAN 1' },
    };

    expect(writeEmail({ ...about, order }, LOOK, LTR).text).toContain(
      'Payment: Bank transfer\nIBAN 1',
    );
    const paid = { ...order, financialStatus: 'paid' as const };
    expect(writeEmail({ ...about, order: paid }, LOOK, LTR).text).not.toContain('IBAN');
  });

  it('link to a carrier over the web only, and to the order otherwise', () => {
    const about = sample('shipping_confirmation');
    const text = (trackingUrl: string) =>
      writeEmail({ ...about, shipment: { ...about.shipment, trackingUrl } }, LOOK, LTR).text;

    expect(text('https://post.example.com/1')).toContain(
      'Track your package: https://post.example.com/1',
    );
    expect(text('javascript:alert(1)')).toContain(`View your order: ${LOOK.url}`);
    expect(text('')).toContain(`View your order: ${LOOK.url}`);
  });

  it('tell a part of an order from the whole', () => {
    const about = sample('shipping_confirmation');
    const order = { ...about.order, fulfillmentStatus: 'partially_fulfilled' as const };

    expect(writeEmail({ ...about, order }, LOOK, LTR).subject).toBe(
      'A part of your order #1001 is on its way',
    );
  });

  it('promise money back only while the store has some, and keep a suspicion to staff', () => {
    const about = sample('order_cancelled');
    const text = (reason: string, financialStatus: 'paid' | 'pending' | 'refunded') =>
      writeEmail({ ...about, reason, order: { ...about.order, financialStatus } }, LOOK, LTR).text;

    expect(text('customer', 'paid')).toContain('when your payment is given back');
    expect(text('customer', 'pending')).not.toContain('given back');
    expect(text('customer', 'refunded')).not.toContain('given back');
    expect(text('fraud', 'paid')).toContain('Lamps <& Co> cancelled your order #1001.');
    expect(text('fraud', 'paid').toLowerCase()).not.toContain('fraud');
  });

  it('keep a sign-in code out of what the log keeps', () => {
    expect(writeEmail(sample('sign_in_code'), LOOK, LTR)).toMatchObject({
      subject: '123456 is your sign-in code for Lamps <& Co>',
      loggedSubject: 'Your sign-in code',
    });
  });
});

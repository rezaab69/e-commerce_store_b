import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { EmailMessage, EmailProvider } from '../../../runtime/email/email.ts';
import { adminAccountLinks, LocalizedAccountEmailSender } from './account-email-sender.ts';

function recordingProvider(): EmailProvider & { readonly sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    name: 'recorder',
    send: (message) => {
      sent.push(message);
      return Promise.resolve('<recorded@example.com>');
    },
    close: () => undefined,
  };
}

const link = 'https://admin.example.com/verify-email#token=abc';

describe('LocalizedAccountEmailSender (P1.1.6)', () => {
  it('writes the verification email from the catalog, in the base layout', async () => {
    const provider = recordingProvider();

    await new LocalizedAccountEmailSender(provider).send({
      kind: 'verify_email',
      to: 'ada@example.com',
      name: 'Ada <script>',
      locale: 'en',
      link,
      signIn: null,
    });

    const [message] = provider.sent;
    expect(message?.to).toBe('ada@example.com');
    expect(message?.subject).toBe('Verify your email address');
    expect(message?.text).toContain('Hello Ada <script>,');
    expect(message?.text).toContain(`Verify email address: ${link}`);
    expect(message?.text).toContain('for 24 hours');
    expect(message?.html).toContain('Hello Ada &lt;script&gt;,');
    expect(message?.html).toContain('StoreBuilder account');
  });

  it('writes the reset and account-exists emails', async () => {
    const provider = recordingProvider();
    const sender = new LocalizedAccountEmailSender(provider);
    const base = { to: 'ada@example.com', name: 'Ada', locale: 'en', link, signIn: null };

    await sender.send({ ...base, kind: 'password_reset' });
    await sender.send({ ...base, kind: 'account_exists' });

    expect(provider.sent.map((message) => message.subject)).toEqual([
      'Reset your password',
      'You already have an account',
    ]);
  });

  it('says where and when somebody signed in', async () => {
    const provider = recordingProvider();
    const sender = new LocalizedAccountEmailSender(provider);
    const base = { to: 'ada@example.com', name: 'Ada', locale: 'en', link };
    const signIn = {
      id: '019ab000-0000-7000-8000-000000000001' as Uuid,
      userId: '019ab000-0000-7000-8000-000000000002' as Uuid,
      outcome: 'succeeded',
      method: 'password',
      ip: '203.0.113.7',
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0',
      occurredAt: new Date('2026-12-26T10:00:00.000Z'),
    } as const;

    await sender.send({ ...base, kind: 'new_device', signIn });
    await sender.send({
      ...base,
      kind: 'new_device',
      signIn: { ...signIn, ip: null, userAgent: null },
    });

    expect(provider.sent[0]?.text).toMatch(
      /Firefox, Linux, address 203\.0\.113\.7, on December 26, 2026.+10:00.AM UTC/,
    );
    expect(provider.sent[1]?.text).toContain('used in before: –, address –');
  });

  it('writes in the source language when the account’s language has no catalog', async () => {
    const provider = recordingProvider();

    await new LocalizedAccountEmailSender(provider).send({
      kind: 'password_reset',
      to: 'ada@example.com',
      name: 'Ada',
      locale: 'de',
      link,
      signIn: null,
    });

    expect(provider.sent[0]?.subject).toBe('Reset your password');
    expect(provider.sent[0]?.html).toContain('lang="en"');
  });

  it('writes in Persian, right to left, to who chose it', async () => {
    const provider = recordingProvider();

    await new LocalizedAccountEmailSender(provider).send({
      kind: 'password_reset',
      to: 'ada@example.com',
      name: 'Ada',
      locale: 'fa',
      link,
      signIn: null,
    });

    expect(provider.sent[0]?.subject).toBe('بازنشانی گذرواژه');
    expect(provider.sent[0]?.html).toMatch(/lang="fa"[^>]*dir="rtl"/);
  });
});

describe('adminAccountLinks', () => {
  it('puts the token in the fragment, which browsers never send to a server', () => {
    const links = adminAccountLinks('https://admin.example.com/');

    expect(links.verifyEmail('a+b/c')).toBe(
      'https://admin.example.com/verify-email#token=a%2Bb%2Fc',
    );
    expect(links.resetPassword('t')).toBe('https://admin.example.com/reset-password#token=t');
    expect(links.signIn()).toBe('https://admin.example.com/sign-in');
  });
});

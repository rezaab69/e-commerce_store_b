import { describe, expect, it } from 'vitest';

import type { EmailMessage, EmailProvider } from '../../../runtime/email/email.ts';
import { adminInvitationLinks, LocalizedInvitationEmailSender } from './invitation-email-sender.ts';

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

const link = 'https://admin.example.com/accept-invitation#token=abc';

describe('LocalizedInvitationEmailSender (P1.4.3)', () => {
  it('names the inviter and the store, in the base layout', async () => {
    const provider = recordingProvider();

    await new LocalizedInvitationEmailSender(provider).send({
      to: 'bob@example.com',
      storeName: 'Northwind <Lamps>',
      inviterName: 'Ada',
      locale: 'en',
      link,
    });

    const [message] = provider.sent;
    expect(message?.to).toBe('bob@example.com');
    expect(message?.subject).toBe('Ada invited you to Northwind <Lamps>');
    expect(message?.text).toContain(`Accept the invitation: ${link}`);
    expect(message?.text).toContain('for 7 days');
    expect(message?.html).toContain('Northwind &lt;Lamps&gt;');
  });

  it('does without an inviter whose account is gone, and falls back to the source language', async () => {
    const provider = recordingProvider();

    await new LocalizedInvitationEmailSender(provider).send({
      to: 'bob@example.com',
      storeName: 'Northwind',
      inviterName: null,
      locale: 'xx',
      link,
    });

    expect(provider.sent.map(({ subject }) => subject)).toEqual(['You are invited to Northwind']);
  });
});

describe('adminInvitationLinks', () => {
  it('links to the admin with the token in the fragment', () => {
    expect(adminInvitationLinks('https://admin.example.com/').acceptInvitation('a+b/c')).toBe(
      'https://admin.example.com/accept-invitation#token=a%2Bb%2Fc',
    );
  });
});

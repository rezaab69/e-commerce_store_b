import { describe, expect, it } from 'vitest';

import { LOOK, notificationTestbed, STORE } from '../test-support/testbed.ts';
import { NOTIFICATIONS, type NotificationType } from '../domain/notification.ts';
import { templateIssues } from '../domain/template.ts';
import { ManageNotifications } from './managing.ts';
import { emailLanguage, writeEmail } from './rendering.ts';
import { sampleNotification } from './sample.ts';
import { defaultTemplate, wordsFor } from './templates.ts';

const TYPES = Object.keys(NOTIFICATIONS) as NotificationType[];
const WORDS = { subject: 'Hi {{store_name}}', title: 'Hi', body: 'One.\n\nTwo.' };

function managing() {
  const bed = notificationTestbed();
  return { ...bed, notifications: new ManageNotifications(bed.deps) };
}

describe('the default words of an email (NTF-002)', () => {
  it.each(TYPES)('of %s are a template that can be saved as it is', (type) => {
    const words = defaultTemplate(type, emailLanguage('en'));
    expect(templateIssues(type, words)).toEqual([]);
    expect(words).toMatchSnapshot();
  });

  it.each(TYPES)('of %s say what the email says without a template', (type) => {
    const notification = sampleNotification(type, LOOK);
    const language = emailLanguage('en');
    const plain = writeEmail(notification, LOOK, language);
    const template = defaultTemplate(type, language);
    const written = writeEmail(notification, LOOK, language, { template });
    // The reason of a cancellation is the one thing a template cannot tell apart.
    if (type === 'order_cancelled') expect(written.subject).toBe(plain.subject);
    else expect(written).toEqual({ ...plain, loggedSubject: written.loggedSubject });
  });
});

describe('the words of the store', () => {
  it('are saved at the version read, and the default comes back', async () => {
    const { notifications } = managing();
    const { words } = notifications;
    expect(await words.get('order_confirmation', 'fa-ir')).toMatchObject({
      value: { locale: 'fa-IR', isCustomized: false, version: 1 },
    });
    expect(await words.replace('order_confirmation', 'fa-ir', 1, WORDS)).toMatchObject({
      value: { kind: 'changed', template: { ...WORDS, isCustomized: true, version: 2 } },
    });
    expect(await words.replace('order_confirmation', 'fa-IR', 1, WORDS)).toMatchObject({
      value: { kind: 'conflict', current: { version: 2 } },
    });
    expect(await notifications.templates()).toContainEqual({
      type: 'order_confirmation',
      audience: 'shopper',
      customizedLocales: ['fa-IR'],
    });
    expect(await words.restore('order_confirmation', 'fa-IR')).toMatchObject({
      value: { isCustomized: false, version: 1 },
    });
  });

  it('are refused with an unknown variable, or in no language', async () => {
    const { words } = managing().notifications;
    const wrong = { ...WORDS, body: '{{password}}' };
    expect(await words.replace('order_confirmation', 'en', 1, wrong)).toMatchObject({
      ok: false,
      error: { issues: [{ path: 'body', code: 'unknown_variable' }] },
    });
    expect(await words.get('order_confirmation', 'no--language')).toMatchObject({ ok: false });
  });

  it('are used for their language, and for its regions', async () => {
    const { deps, notifications } = managing();
    await notifications.words.replace('order_confirmation', 'fa', 1, WORDS);
    const used = await wordsFor(deps.templates(), 'order_confirmation', 'fa-IR');
    expect(used).toMatchObject({ language: { locale: 'fa' }, template: WORDS });
    expect(await wordsFor(deps.templates(), 'order_confirmation', 'de')).toMatchObject({
      language: { locale: 'en' },
      template: null,
    });
    const { html } = await notifications.preview(STORE, 'order_confirmation', 'fa-IR');
    expect(html).toContain('<html lang="fa" dir="rtl">');
    expect(html).toMatch(/One\.<\/p>\s*<p[^>]*>Two\./);
  });

  it('can be seen before they are saved', async () => {
    const { notifications, templates } = managing();
    const seen = await notifications.previewOf(STORE, 'order_confirmation', 'de', WORDS);
    expect(seen).toMatchObject({ ok: true, value: { subject: 'Hi Lamps <& Co>' } });
    expect(templates.size).toBe(0);
    const wrong = { ...WORDS, title: '{{x}}' };
    expect(await notifications.previewOf(STORE, 'order_confirmation', 'de', wrong)).toMatchObject({
      ok: false,
    });
  });
});

describe('an attack through a template or a value (P6-WP6 Verify)', () => {
  it('stays text in the email, and one line in its subject', () => {
    const evil = '<script>alert(1)</script>\r\nBcc: all@example.com {{constructor}}';
    const notification = {
      type: 'staff_contact_message' as const,
      name: evil,
      email: 'eve@example.com',
      message: 'Hello',
    };
    const template = {
      subject: '{{sender_name}}',
      title: '{{sender_name}}',
      body: '<img src=x onerror=alert(1)> {{sender_name}} {{sender_email}}',
    };
    const written = writeEmail(notification, LOOK, emailLanguage('en'), { template });
    expect(written.subject).not.toMatch(/[\r\n]/);
    expect(written.html).not.toMatch(/<script|<img/i);
    expect(written.html).toContain('&lt;script&gt;');
    expect(written.html).toContain('{{constructor}}');
  });

  it('never puts a sign-in code into the log', () => {
    const template = { subject: 'Code: {{code}}', title: '{{code}}', body: '{{code}}' };
    const notification = { type: 'sign_in_code' as const, code: '123456' };
    const written = writeEmail(notification, LOOK, emailLanguage('en'), { template });
    expect(written.subject).toBe('Code: 123456');
    expect(written.loggedSubject).toBe('Code:');
  });

  it('cannot leave through the footer of the business', () => {
    const look = { ...LOOK, footer: '</p><script>x</script>\nLine' };
    const { html, text } = writeEmail(sampleNotification('sign_in_code', look), look, {
      ...emailLanguage('en'),
    });
    expect(html).toContain('&lt;/p&gt;&lt;script&gt;x&lt;/script&gt;<br>Line');
    expect(text).toContain('</p><script>x</script>\nLine');
  });
});

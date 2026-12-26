// A store's forms on its own host (CNT-006): who may post them, what is dropped, what the API says and
// how a page with and without a script hears of it.
import { ApiError } from '@sb/api-client';
import { createFormatters } from '@sb/i18n';
import { describe, expect, it, vi } from 'vitest';

import { translatorFor } from '../i18n.ts';
import { formResponse, type FormsApi } from './forms.ts';
import type { PageLook } from './page-parts.ts';

const LOOK: PageLook = {
  storeName: 'Lamp Works',
  countryCode: 'DE',
  locale: 'en',
  t: translatorFor('en'),
  formatters: createFormatters({ locale: 'en', timeZone: 'UTC' }),
  policies: [],
  variables: {},
  fontFaces: '',
};

const MESSAGE = { name: ' Ada ', email: 'ada@example.test', message: 'Hi' };

function sending(outcome: () => Promise<void> = () => Promise.resolve()) {
  const submitContactForm = vi.fn(outcome);
  const subscribeToNewsletter = vi.fn(outcome);
  const failures: unknown[] = [];
  const post = (
    form: 'contact' | 'newsletter',
    fields: Readonly<Record<string, string>>,
    headers: Readonly<Record<string, string>> = {},
  ) =>
    formResponse(
      {
        request: new Request(`https://lamps.example/forms/${form}`, {
          method: 'POST',
          body: new URLSearchParams(fields),
          headers: { 'sec-fetch-site': 'same-origin', host: 'lamps.example', ...headers },
        }),
        api: { submitContactForm, subscribeToNewsletter } as unknown as FormsApi,
        look: () => Promise.resolve(LOOK),
        onFailure: (error) => failures.push(error),
      },
      form,
    );
  return { post, submitContactForm, subscribeToNewsletter, failures };
}

const JSON_WANTED = { accept: 'application/json' };
const refused = (status: number) => () =>
  Promise.reject(new ApiError('http', { status, message: 'Refused' } as never));

describe('the store’s forms', () => {
  it('send a message and a sign-up, and tell a page’s script', async () => {
    const { post, submitContactForm, subscribeToNewsletter } = sending();
    const answer = await post('contact', MESSAGE, JSON_WANTED);
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('private, no-store');
    expect(await answer.json()).toEqual({ outcome: 'sent' });
    expect(submitContactForm).toHaveBeenCalledWith({
      body: { name: 'Ada', email: 'ada@example.test', message: 'Hi' },
    });
    await post('newsletter', { email: 'ada@example.test' }, JSON_WANTED);
    expect(subscribeToNewsletter).toHaveBeenCalledWith({ body: { email: 'ada@example.test' } });
  });

  it('answer a browser without scripts with a page, and the way back', async () => {
    const { post } = sending();
    const answer = await post('contact', MESSAGE, {
      referer: 'https://lamps.example/pages/contact?x="><script>',
    });
    const page = await answer.text();
    expect(answer.headers.get('content-type')).toContain('text/html');
    expect(page).toContain('Thank you. Your message is on its way to the store.');
    expect(page).toMatch(/href="\/pages\/contact\?x=[^"]*"/);
    expect(page).not.toContain('<script>');
    // Another site's address is no way back.
    const elsewhere = await post('contact', MESSAGE, { referer: 'https://evil.example/x' });
    expect(await elsewhere.text()).toContain('<a class="link" href="/">Go back</a>');
  });

  it('drop what a program filled in everywhere, and say nothing of it', async () => {
    const { post, submitContactForm } = sending();
    const answer = await post('contact', { ...MESSAGE, website: 'https://x.example' }, JSON_WANTED);
    expect(await answer.json()).toEqual({ outcome: 'sent' });
    expect(submitContactForm).not.toHaveBeenCalled();
  });

  it('refuse another site’s page, and what is no form', async () => {
    const { post, submitContactForm } = sending();
    expect((await post('contact', MESSAGE, { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await post('contact', MESSAGE, { 'content-type': 'text/plain' })).status).toBe(415);
    const long = { ...MESSAGE, message: 'x'.repeat(70_000) };
    expect((await post('contact', long)).status).toBe(413);
    expect(submitContactForm).not.toHaveBeenCalled();
  });

  it.each([
    [422, 'invalid', 422],
    [429, 'limited', 429],
    [500, 'failed', 503],
  ])('say what the API’s %i means', async (status, outcome, answered) => {
    const { post, failures } = sending(refused(status));
    const answer = await post('newsletter', { email: 'x' }, JSON_WANTED);
    expect(answer.status).toBe(answered);
    expect(await answer.json()).toEqual({ outcome });
    expect(failures).toHaveLength(status === 500 ? 1 : 0);
  });
});

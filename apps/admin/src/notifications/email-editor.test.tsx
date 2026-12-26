import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem, storeOfMe } from '../../test/fake-api.ts';
import { renderAdmin } from '../../test/render.tsx';

const PATH = `/stores/${IDS.store}/settings/notifications/order_confirmation`;

const TEMPLATE = {
  type: 'order_confirmation',
  locale: 'de',
  subject: 'Order {{order_name}} confirmed',
  title: 'Thank you',
  body: 'We received {{order_name}}.',
  isCustomized: false,
  variables: ['store_name', 'order_name'] as const,
  version: 1,
  updatedAt: null,
} as const;
const template = (changes: object = {}) => ({
  ...TEMPLATE,
  variables: [...TEMPLATE.variables],
  ...changes,
});

const answering = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    getEmailTemplate: () => Promise.resolve(template()),
    previewEmailTemplate: ({ body, params }) =>
      Promise.resolve({
        type: params.type,
        from: 'Northwind',
        replyTo: '',
        subject: body.subject,
        html: `<p>${body.body}</p>`,
        text: body.body,
      }),
    ...overrides,
  });

describe('the words of an email (NTF-002, P6.6.1)', () => {
  it('are written in the store’s language, with a preview, and saved', async () => {
    const api = answering({
      replaceEmailTemplate: ({ body }) =>
        Promise.resolve(template({ ...body, isCustomized: true, version: 2 })),
    });
    const { user } = renderAdmin(PATH, api);
    const subject = await screen.findByLabelText<HTMLInputElement>('Subject');
    expect(
      screen.getByText('These are the standard words. Change them to use your own.'),
    ).toBeTruthy();
    await user.clear(subject);
    await user.type(subject, 'Danke ');
    await user.click(screen.getByRole('button', { name: 'Insert: Order number' }));
    expect(subject.value).toBe('Danke {{order_name}}');
    const frame = await screen.findByTitle<HTMLIFrameElement>('The email');
    expect(frame.getAttribute('sandbox')).toBe('');
    await waitFor(() => {
      expect(api.previewEmailTemplate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          params: { storeId: IDS.store, type: 'order_confirmation', locale: 'de' },
          body: { subject: 'Danke {{order_name}}', title: TEMPLATE.title, body: TEMPLATE.body },
        }),
        expect.anything(),
      );
    });
    // A test is of what is saved.
    const test = screen.getByRole<HTMLButtonElement>('button', { name: 'Send test' });
    expect(test.disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The email is saved')).toBeTruthy();
    expect(api.replaceEmailTemplate).toHaveBeenCalledWith({
      params: { storeId: IDS.store, type: 'order_confirmation', locale: 'de' },
      body: { subject: 'Danke {{order_name}}', title: TEMPLATE.title, body: TEMPLATE.body },
      expectedVersion: 1,
    });
    await user.click(test);
    expect(api.sendTestNotification).toHaveBeenCalledWith({
      params: { storeId: IDS.store, type: 'order_confirmation' },
      query: { locale: 'de' },
    });
  });

  it('say where a detail is unknown, and what somebody else saved', async () => {
    const api = answering({
      replaceEmailTemplate: () =>
        Promise.reject(
          problem(422, {
            errors: [{ path: 'body', code: 'unknown_variable', message: 'No such variable' }],
          }),
        ),
    });
    const { user } = renderAdmin(PATH, api);
    await user.type(await screen.findByLabelText('Text'), ' x');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('This email has no such detail. Insert one from the list below.'),
    ).toBeTruthy();

    const theirs = template({ body: 'Theirs', isCustomized: true, version: 4 });
    api.replaceEmailTemplate.mockImplementation(() =>
      Promise.reject(problem(412, { current: theirs })),
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this email')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load their words' }));
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLTextAreaElement>('Text').value).toBe('Theirs');
    });
  });

  it('go back to the standard ones after a question, per language', async () => {
    const api = answering({
      getEmailTemplate: ({ params }) =>
        Promise.resolve(
          template({ locale: params.locale, isCustomized: params.locale === 'fa', version: 3 }),
        ),
      restoreEmailTemplate: () => Promise.resolve(template({ locale: 'fa' })),
    });
    const { user } = renderAdmin(`${PATH}?language=fa`, api);
    await user.click(await screen.findByRole('button', { name: 'Restore the standard words' }));
    const question = await screen.findByRole('alertdialog');
    await user.click(within(question).getByRole('button', { name: 'Restore the standard words' }));
    expect(await screen.findByText('The standard words are back')).toBeTruthy();
    expect(api.restoreEmailTemplate).toHaveBeenCalledWith({
      params: { storeId: IDS.store, type: 'order_confirmation', locale: 'fa' },
    });
    expect(screen.queryByRole('button', { name: 'Restore the standard words' })).toBeNull();
  });

  it('are only read by a role that cannot change them; another type is not found', async () => {
    const api = answering({
      getMe: () =>
        Promise.resolve(
          me({ stores: [storeOfMe({ permissions: ['store:read', 'settings:read'] })] }),
        ),
    });
    renderAdmin(PATH, api);
    const subject = await screen.findByLabelText<HTMLInputElement>('Subject');
    expect(subject.closest('fieldset')?.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Send test' })).toBeNull();
  });

  it('exist for the emails there are', async () => {
    renderAdmin(`/stores/${IDS.store}/settings/notifications/spam`, answering());
    expect(await screen.findByText('Page not found')).toBeTruthy();
  });
});

describe('the look of emails (P6.6.2)', () => {
  it('has a color and the business under it, and only what changed is sent', async () => {
    const api = fakeApi({
      updateNotificationSettings: ({ body: { color = '', footer = '' } }) =>
        Promise.resolve({ senderName: '', logoId: null, color, footer, version: 2 }),
    });
    const { user } = renderAdmin(`/stores/${IDS.store}/settings/notifications`, api);
    await user.type(await screen.findByLabelText('Button color'), '#12');
    await user.type(screen.getByLabelText('Business details'), 'Northwind Ltd');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a color like #1f4ed8.')).toBeTruthy();
    await user.type(screen.getByLabelText('Button color'), '3456');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateNotificationSettings).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: { color: '#123456', footer: 'Northwind Ltd' },
      expectedVersion: 1,
    });
  });
});

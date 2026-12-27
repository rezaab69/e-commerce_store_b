// The language of the admin, the help menu, the platform's announcements, and the way out of the
// onboarding emails (P7.9.2 to P7.9.5).
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import { loadLanguage, preferredLocale, rememberLocale } from './i18n/locales.ts';

const HOME = `/stores/${IDS.store}`;

afterEach(() => {
  localStorage.clear();
});

describe('the language (P7.9.4)', () => {
  it('is the one of the account, right to left where it is written so', async () => {
    const persian = { ...me(), user: { ...me().user, locale: 'fa' } };
    renderAdmin(HOME, fakeApi({ getMe: () => Promise.resolve(persian) }));
    expect(await screen.findByRole('link', { name: 'سفارش‌ها' })).toBeTruthy();
    expect(document.documentElement.lang).toBe('fa');
    expect(document.documentElement.dir).toBe('rtl');
    expect(preferredLocale()).toBe('fa');
  });

  it('is changed in the account, which keeps it', async () => {
    let locale = 'en';
    const api = fakeApi({
      getMe: () => Promise.resolve({ ...me(), user: { ...me().user, locale } }),
      updateMyPreferences: () => {
        locale = 'fa';
        return Promise.resolve({ locale: 'fa', tips: true });
      },
    });
    const { user } = renderAdmin('/account/security', api);
    const main = await screen.findByRole('main');
    await user.click(await within(main).findByRole('combobox', { name: 'Language' }));
    await user.click(await screen.findByRole('option', { name: 'فارسی' }));
    expect(await screen.findByRole('heading', { name: 'ترجیحات' })).toBeTruthy();
    expect(api.updateMyPreferences).toHaveBeenCalledWith({ body: { locale: 'fa' } });
  });

  it('is asked of the browser before anybody is signed in', async () => {
    expect(preferredLocale()).toBe('en');
    rememberLocale('fa');
    expect(preferredLocale()).toBe('fa');
    expect((await loadLanguage('fa-IR')).locale).toBe('fa');
    expect((await loadLanguage('de')).locale).toBe('en');
  });
});

describe('the wish for tips (P7.9.2)', () => {
  it('is taken back in the account', async () => {
    const api = fakeApi({
      updateMyPreferences: () => Promise.resolve({ locale: 'en', tips: false }),
    });
    const { user } = renderAdmin('/account/security', api);
    const box = await screen.findByRole('checkbox', { name: /help me set up a new store/ });
    await user.click(box);
    expect(api.updateMyPreferences).toHaveBeenCalledWith({ body: { tips: false } });
    await waitFor(() => {
      expect(box).toHaveProperty('checked', false);
    });
  });

  it('is taken back with the link of an email, by whoever has it', async () => {
    const api = fakeApi({
      getMe: () => Promise.reject(problem(401)),
      stopOnboardingEmails: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/stop-emails#usr_1.proof', api);
    expect(api.stopOnboardingEmails).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Stop these emails' }));
    expect(await screen.findByRole('heading', { name: 'These emails have stopped' })).toBeTruthy();
    expect(api.stopOnboardingEmails).toHaveBeenCalledWith({ body: { token: 'usr_1.proof' } });
  });
});

describe('help (P7.9.3)', () => {
  it('leads to the article about the page', async () => {
    const { user } = renderAdmin(`${HOME}/orders`);
    await user.click(await screen.findByRole('button', { name: 'Help' }));
    const link = await screen.findByRole('menuitem', { name: 'Help with this page' });
    expect(link.getAttribute('href')).toBe('http://localhost:3001/help/orders');
    // Nobody to write to, and no status page, in development.
    expect(screen.queryByRole('menuitem', { name: 'Write to support' })).toBeNull();
  });
});

describe('announcements (P7.9.5)', () => {
  const listAnnouncements = () =>
    Promise.resolve({
      data: [
        {
          id: 'ann_01h455vb4pex5vsknk084sn02q',
          tone: 'warning' as const,
          title: 'Maintenance on Friday',
          body: 'The admin is away for an hour.',
          locale: 'en',
          url: 'https://status.example.com',
        },
      ],
    });

  it('are above every page until they are put away', async () => {
    const { user } = renderAdmin(HOME, fakeApi({ listAnnouncements }));
    const bar = await screen.findByRole('region', { name: 'Announcements' });
    expect(within(bar).getByText('The admin is away for an hour.')).toBeTruthy();
    expect(within(bar).getByRole('link', { name: 'Read more' }).getAttribute('href')).toBe(
      'https://status.example.com',
    );
    await user.click(within(bar).getByRole('button', { name: /^Close/ }));
    expect(screen.queryByRole('region', { name: 'Announcements' })).toBeNull();
    expect(localStorage.getItem('sb.admin.announcements.closed')).toContain('ann_');
  });

  it('are left out when they cannot be read, and the page opens', async () => {
    renderAdmin(HOME, fakeApi({ listAnnouncements: () => Promise.reject(problem(500)) }));
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Announcements' })).toBeNull();
  });
});

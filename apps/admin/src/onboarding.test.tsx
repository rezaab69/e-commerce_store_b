// From a new store to an open one (P5-WP9; TEN-007, TEN-008): the welcome page, the setup guide, sample
// data, the launch, and Online store → Preferences.
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  CATALOG,
  DRAFT_THEME_INSTANCE,
  fakeApi,
  IDS,
  problem,
  READINESS,
  STORE,
  STOREFRONT_SETTINGS,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const HOME = `/stores/${IDS.store}`;
const params = { storeId: IDS.store };

describe('the welcome page (P5.9.2)', () => {
  it('installs and publishes the theme chosen, and adds samples', async () => {
    const api = fakeApi({
      installTheme: () => Promise.resolve(DRAFT_THEME_INSTANCE),
      publishTheme: () => Promise.resolve({ ...DRAFT_THEME_INSTANCE, role: 'published' }),
      addSampleData: () => Promise.resolve({ products: 6, collections: 2 }),
    });
    const { user, router } = renderAdmin(`${HOME}/welcome`, api);
    const usual = await screen.findByRole('button', { name: 'Choose Base' });
    expect(usual.getAttribute('aria-pressed')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Choose Bazaar' }));
    expect(usual.getAttribute('aria-pressed')).toBe('false');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(HOME);
    });
    expect(api.installTheme).toHaveBeenCalledWith({
      params,
      body: { themeId: CATALOG[1]?.id },
    });
    expect(api.publishTheme).toHaveBeenCalledWith({
      params: { ...params, themeId: DRAFT_THEME_INSTANCE.id },
    });
    expect(api.addSampleData).toHaveBeenCalled();
  });

  it('keeps the usual theme, without samples, and says when something failed', async () => {
    const api = fakeApi({
      addSampleData: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user, router } = renderAdmin(`${HOME}/welcome`, api);
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Not everything worked')).toBeTruthy();
    expect(router.state.location.pathname).toBe(HOME);
    expect(api.installTheme).not.toHaveBeenCalled();
  });

  it('shows each theme with a sample store, in its looks', async () => {
    const { user } = renderAdmin(`${HOME}/welcome`, fakeApi());
    await user.click(await screen.findByRole('button', { name: 'Preview Base' }));
    const dialog = await screen.findByRole('dialog', { name: 'Base' });
    const frame = within(dialog).getByTitle<HTMLIFrameElement>('Base with a sample store');
    expect(frame.src).toBe('http://stores.localhost:3000/demo/base/en/classic/index');
    await user.click(within(dialog).getByRole('combobox', { name: 'Look' }));
    await user.click(await screen.findByRole('option', { name: 'Midnight' }));
    await user.click(within(dialog).getByRole('combobox', { name: 'Page' }));
    await user.click(await screen.findByRole('option', { name: 'Product' }));
    expect(frame.src).toBe('http://stores.localhost:3000/demo/base/en/midnight/product');
  });
});

describe('the setup guide (P5.9.1, P5.9.4)', () => {
  it('says what is done and what is missing, and waits with the launch', async () => {
    renderAdmin(HOME, fakeApi());
    const guide = await screen.findByRole('region', { name: 'Set up your store' });
    expect(within(guide).getByText('2 of 6 steps done')).toBeTruthy();
    const steps = within(guide).getAllByRole('listitem');
    expect(steps.map((step) => /Done|Not done yet/.exec(step.textContent)?.[0])).toEqual([
      'Done',
      'Done',
      'Not done yet',
      'Not done yet',
      'Not done yet',
      'Not done yet',
    ]);
    expect(within(guide).getByRole('link', { name: 'Payments' }).getAttribute('href')).toBe(
      `${HOME}/settings/payments`,
    );
    expect(
      within(guide).getByRole('button', { name: 'Launch store' }).hasAttribute('disabled'),
    ).toBe(true);
  });

  it('launches a store that is ready, and is gone afterwards', async () => {
    let launchedAt: string | null = null;
    const ready = {
      ...READINESS,
      isReady: true,
      checks: READINESS.checks.map(({ check }) => ({ check, passed: true })),
    };
    const api = fakeApi({
      getLaunchReadiness: () => Promise.resolve({ ...ready, launchedAt }),
      launchStore: () => {
        launchedAt = '2026-12-24T12:00:00.000Z';
        return Promise.resolve({ ...STORE, launchedAt });
      },
    });
    const { user } = renderAdmin(HOME, api);
    await user.click(await screen.findByRole('button', { name: 'Launch store' }));
    expect(await screen.findByText(/is open$/)).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Set up your store' })).toBeNull();
    });
  });

  it('asks for a verified email, and names what the API still misses', async () => {
    const unverified = { ...READINESS, isReady: true, isEmailVerified: false };
    const { user } = renderAdmin(
      HOME,
      fakeApi({ getLaunchReadiness: () => Promise.resolve(unverified) }),
    );
    expect(await screen.findByText('Verify your email address first')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Launch store' }).hasAttribute('disabled')).toBe(
      true,
    );
    cleanup();
    const refusal = problem(409, {
      code: 'conflict',
      errors: [{ path: 'shipping', code: 'not_ready', message: 'Add a shipping rate.' }],
    });
    renderAdmin(
      HOME,
      fakeApi({
        getLaunchReadiness: () => Promise.resolve({ ...unverified, isEmailVerified: true }),
        launchStore: () => Promise.reject(refusal),
      }),
    );
    await user.click(await screen.findByRole('button', { name: 'Launch store' }));
    expect(await screen.findByText('Add a shipping rate.')).toBeTruthy();
  });

  it('offers samples to an empty store, and removes them in one click', async () => {
    let counts = { products: 0, collections: 0 };
    const empty = {
      ...READINESS,
      checks: READINESS.checks.map(({ check }) => ({ check, passed: false })),
    };
    const api = fakeApi({
      getLaunchReadiness: () => Promise.resolve(empty),
      getSampleData: () => Promise.resolve(counts),
      addSampleData: () => {
        counts = { products: 6, collections: 2 };
        return Promise.resolve(counts);
      },
      removeSampleData: () => {
        counts = { products: 0, collections: 0 };
        return Promise.resolve(undefined);
      },
    });
    const { user } = renderAdmin(HOME, api);
    await user.click(await screen.findByRole('button', { name: 'Add sample data' }));
    expect(await screen.findByText(/6 products and 2 collections are samples/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove sample data' }));
    expect(await screen.findByRole('button', { name: 'Add sample data' })).toBeTruthy();
  });
});

describe('Online store → Preferences (P5.9.3)', () => {
  const PATH = `${HOME}/online-store/preferences`;

  it('asks for a password before it turns it on, and never shows it again', async () => {
    const api = fakeApi({
      updateStorefrontSettings: () =>
        Promise.resolve({
          ...STOREFRONT_SETTINGS,
          homeTitle: 'Lamps',
          isPasswordEnabled: true,
          hasPassword: true,
          version: 2,
        }),
    });
    const { user } = renderAdmin(PATH, api);
    await user.type(
      await screen.findByRole('textbox', { name: 'Title of the home page' }),
      'Lamps',
    );
    await user.click(screen.getByRole('checkbox', { name: 'Ask visitors for a password' }));
    const save = () => user.click(screen.getByRole('button', { name: 'Save' }));
    await save();
    expect(await screen.findByText('Set a password.')).toBeTruthy();
    const password = screen.getByRole('textbox', { name: 'Password' });
    await user.type(password, 'abc');
    await save();
    expect(await screen.findByText('Use at least 4 characters.')).toBeTruthy();
    await user.type(password, 'def');
    await save();
    expect(await screen.findByText('Preferences saved')).toBeTruthy();
    expect(api.updateStorefrontSettings).toHaveBeenCalledWith({
      params,
      expectedVersion: 1,
      body: {
        homeTitle: 'Lamps',
        homeDescription: '',
        isPasswordEnabled: true,
        password: 'abcdef',
      },
    });
    const field = await screen.findByRole<HTMLInputElement>('textbox', { name: 'New password' });
    expect(field.value).toBe('');
  });

  it('saves again over settings that changed meanwhile', async () => {
    const versions: number[] = [];
    const api = fakeApi({
      updateStorefrontSettings: ({ expectedVersion }) => {
        versions.push(expectedVersion);
        const settings = { ...STOREFRONT_SETTINGS, homeTitle: 'Mine', version: 6 };
        return versions.length === 1
          ? Promise.reject(
              problem(412, {
                code: 'version_conflict',
                current: { ...STOREFRONT_SETTINGS, version: 5 },
              }),
            )
          : Promise.resolve(settings);
      },
    });
    const { user } = renderAdmin(PATH, api);
    await user.type(await screen.findByRole('textbox', { name: 'Title of the home page' }), 'Mine');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Settings changed meanwhile')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Preferences saved')).toBeTruthy();
    expect(versions).toEqual([1, 5]);
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  fakeApi,
  IDS,
  me,
  problem,
  storeOfMe,
  THEME_INSTANCE,
  THEME_SETTINGS,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const THEMES = `/stores/${IDS.store}/online-store/themes`;

describe('Online store → Themes (P3.6.4)', () => {
  it('shows the published theme, the theme library and a link to the store', async () => {
    renderAdmin(THEMES);

    expect(await screen.findByRole('heading', { name: 'Base' })).toBeTruthy();
    const current = screen.getByRole('region', { name: 'Base' });
    // The theme keeps its own name: it is said once.
    expect(within(current).getByText('Version 1.2.0')).toBeTruthy();
    expect(within(current).getByRole('img', { name: 'The look of Base' })).toBeTruthy();
    expect(within(current).getByText('Published')).toBeTruthy();
    const library = screen.getByRole('region', { name: 'Theme library' });
    expect(within(library).getByText('Base (winter)')).toBeTruthy();
    expect(within(library).getByText('Draft')).toBeTruthy();
    const view = await screen.findByRole('link', { name: /View store/ });
    expect(view.getAttribute('href')).toBe('http://northwind.stores.localhost:3000');
    expect(view.getAttribute('target')).toBe('_blank');
  });

  it('builds the settings form from the manifest, in groups, with the theme’s labels', async () => {
    const { api } = renderAdmin(THEMES);

    const colors = await screen.findByRole('region', { name: 'Colors' });
    expect(within(colors).getByLabelText<HTMLInputElement>('Accent').value).toBe('#1d4ed8');
    const layout = screen.getByRole('region', { name: 'Layout' });
    // What is stored wins over the default.
    expect(within(layout).getByLabelText<HTMLInputElement>('Corner radius').value).toBe('12');
    expect(screen.getByRole('combobox', { name: 'Heading weight' }).textContent).toBe('Bold');
    expect(screen.getByRole('radio', { name: 'Start' })).toHaveProperty('checked', true);
    expect(screen.getByRole('combobox', { name: 'Menu' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add to Featured products' })).toBeTruthy();
    // Shown only while "Show announcement" is checked.
    expect(screen.queryByLabelText('Announcement')).toBeNull();
    expect(api.getThemeManifest).toHaveBeenCalledWith(
      { params: { storeId: IDS.store, themeId: IDS.themeInstance }, query: { locale: 'en' } },
      expect.anything(),
    );
  });

  it('saves only what differs from the defaults, at the version read, then publishes', async () => {
    const api = fakeApi({
      updateThemeSettings: ({ body }) => Promise.resolve({ settings: body.settings, version: 5 }),
      getTheme: () => Promise.resolve({ ...THEME_INSTANCE, hasUnpublishedChanges: true }),
      publishTheme: () => Promise.resolve(THEME_INSTANCE),
    });
    const { user } = renderAdmin(THEMES, api);

    const accent = await screen.findByLabelText('Accent');
    await user.clear(accent);
    await user.type(accent, '#ff0000');
    await user.click(screen.getByLabelText('Show announcement'));
    await user.type(screen.getByLabelText('Announcement'), 'Free shipping');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateThemeSettings).toHaveBeenCalledWith({
      params: { storeId: IDS.store, themeId: IDS.themeInstance },
      body: {
        settings: {
          colorAccent: '#ff0000',
          radius: 12,
          showAnnouncement: true,
          announcement: 'Free shipping',
        },
      },
      expectedVersion: 4,
    });

    await user.click(await screen.findByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Changes published')).toBeTruthy();
    expect(api.publishTheme).toHaveBeenCalledWith({
      params: { storeId: IDS.store, themeId: IDS.themeInstance },
    });
  });

  it('applies a style preset over the defaults', async () => {
    const api = fakeApi({
      updateThemeSettings: ({ body }) => Promise.resolve({ settings: body.settings, version: 5 }),
    });
    const { user } = renderAdmin(THEMES, api);

    const presets = within(await screen.findByRole('group', { name: 'Style preset' }));
    await user.click(presets.getByRole('button', { name: 'Midnight' }));
    expect(screen.getByLabelText<HTMLInputElement>('Accent').value).toBe('#fbbf24');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(api.updateThemeSettings).toHaveBeenCalledWith(
        expect.objectContaining({ body: { settings: { colorAccent: '#fbbf24', radius: 12 } } }),
      );
    });
  });

  it('shows a value’s problem at its field, before and after the API checks it', async () => {
    const api = fakeApi({
      updateThemeSettings: () =>
        Promise.reject(
          problem(422, {
            code: 'validation_error',
            errors: [
              { path: 'settings.radius', code: 'too_big', message: 'At most 24, says the API.' },
            ],
          }),
        ),
    });
    const { user } = renderAdmin(THEMES, api);

    const accent = await screen.findByLabelText('Accent');
    await user.clear(accent);
    await user.type(accent, 'red');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This value is not valid.')).toBeTruthy();
    expect(accent.getAttribute('aria-invalid')).toBe('true');
    expect(api.updateThemeSettings).not.toHaveBeenCalled();

    await user.clear(accent);
    await user.type(accent, '#000000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('At most 24, says the API.')).toBeTruthy();
  });

  it('offers to reload when someone else saved the settings first', async () => {
    const api = fakeApi({
      updateThemeSettings: () =>
        Promise.reject(
          problem(412, {
            code: 'version_conflict',
            current: {
              settings: { ...THEME_SETTINGS.settings, colorAccent: '#00ff00' },
              version: 6,
            },
          }),
        ),
    });
    const { user } = renderAdmin(THEMES, api);

    const accent = await screen.findByLabelText('Accent');
    await user.clear(accent);
    await user.type(accent, '#ff0000');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed these settings')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Reload' }));

    expect(screen.getByLabelText<HTMLInputElement>('Accent').value).toBe('#00ff00');
  });

  it('lets a role that may only read see the settings, without saving or publishing', async () => {
    const reader = me({ stores: [storeOfMe({ permissions: ['store:read', 'themes:read'] })] });
    renderAdmin(THEMES, fakeApi({ getMe: () => Promise.resolve(reader) }));

    expect(
      await screen.findByText('You can view these settings but not change them.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Accent')).toHaveProperty('disabled', true);
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });
});

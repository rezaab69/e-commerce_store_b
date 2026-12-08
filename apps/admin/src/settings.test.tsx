import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  fakeApi,
  GENERAL,
  IDS,
  INVITATION,
  me,
  MEMBERS,
  problem,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const SETTINGS = `/stores/${IDS.store}/settings`;

describe('Settings', () => {
  it('lists the settings the role may open', async () => {
    const { user, router } = renderAdmin(SETTINGS);

    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
    await user.click(
      within(screen.getByRole('main')).getByRole('link', { name: /Staff & permissions/ }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${SETTINGS}/staff`);
    });
  });
});

describe('Settings → General', () => {
  it('saves changes with the version it read', async () => {
    const api = fakeApi({
      updateGeneralSettings: () =>
        Promise.resolve({
          ...GENERAL,
          legalName: 'Northwind GmbH',
          orderNumberSuffix: '-DE',
          version: 2,
        }),
    });
    const { user } = renderAdmin(`${SETTINGS}/general`, api);

    const legalName = await screen.findByLabelText('Legal business name');
    expect(await screen.findByText('Germany')).toBeTruthy();
    expect(screen.getByText('Your next order number will look like #1001.')).toBeTruthy();
    await user.type(legalName, 'Northwind GmbH');
    await user.type(screen.getByLabelText('Suffix'), '-DE');
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText('Your next order number will look like #1001-DE.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateGeneralSettings).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: expect.objectContaining({
        legalName: 'Northwind GmbH',
        orderNumberSuffix: '-DE',
      }) as unknown,
      expectedVersion: 1,
    });
    await waitFor(() => {
      expect(screen.queryByText('Unsaved changes')).toBeNull();
    });
  });

  it('checks fields before saving, and keeps the weight unit in the unit system', async () => {
    const { api, user } = renderAdmin(`${SETTINGS}/general`);

    await user.type(await screen.findByLabelText('Contact email'), 'shop');
    await user.type(screen.getByLabelText('Prefix'), ' X');
    await user.click(screen.getByRole('combobox', { name: 'Unit system' }));
    await user.click(await screen.findByRole('option', { name: 'Imperial' }));
    expect(screen.getByRole('combobox', { name: 'Default weight unit' }).textContent).toContain(
      'Pounds (lb)',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(
      await screen.findByText('Enter an email address like name@example.com, or leave it empty.'),
    ).toBeTruthy();
    expect(screen.getByText('Use no spaces.')).toBeTruthy();
    expect(api.updateGeneralSettings).not.toHaveBeenCalled();
  });

  it('puts the API’s field issues on their fields', async () => {
    const api = fakeApi({
      updateGeneralSettings: () =>
        Promise.reject(
          problem(422, {
            errors: [{ path: 'weightUnit', code: 'weight_unit_mismatch', message: 'x' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${SETTINGS}/general`, api);

    await user.type(await screen.findByLabelText('Legal business name'), 'Northwind GmbH');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Choose a unit of the unit system.')).toBeTruthy();
  });

  it('shows what someone else changed, and saves over it on request', async () => {
    const theirs = {
      ...GENERAL,
      name: 'Northwind Lights',
      contactEmail: 'hi@example.com',
      version: 3,
    };
    const api = fakeApi({
      updateGeneralSettings: () => Promise.reject(problem(412, { current: theirs })),
    });
    const { user } = renderAdmin(`${SETTINGS}/general`, api);

    await user.type(await screen.findByLabelText('Legal business name'), 'Northwind GmbH');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Someone else changed these settings')).toBeTruthy();
    expect(screen.getByText(/Changed: Store name and Contact email\./)).toBeTruthy();

    api.updateGeneralSettings.mockImplementation(() =>
      Promise.resolve({ ...theirs, legalName: 'Northwind GmbH', version: 4 }),
    );
    await user.click(screen.getByRole('button', { name: 'Save mine over theirs' }));
    expect(await screen.findByText('Settings saved')).toBeTruthy();
    expect(api.updateGeneralSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 3 }),
    );
  });

  it('loads the other version on request', async () => {
    const theirs = { ...GENERAL, name: 'Northwind Lights', version: 3 };
    const api = fakeApi({
      updateGeneralSettings: () => Promise.reject(problem(412, { current: theirs })),
    });
    const { user } = renderAdmin(`${SETTINGS}/general`, api);

    await user.type(await screen.findByLabelText('Legal business name'), 'Northwind GmbH');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(await screen.findByRole('button', { name: 'Load their version' }));

    expect(screen.getByLabelText<HTMLInputElement>('Store name').value).toBe('Northwind Lights');
    expect(screen.getByLabelText<HTMLInputElement>('Legal business name').value).toBe('');
  });

  it('describes a failure it cannot put on a field', async () => {
    const api = fakeApi({ updateGeneralSettings: () => Promise.reject(problem(403)) });
    const { user } = renderAdmin(`${SETTINGS}/general`, api);

    await user.type(await screen.findByLabelText('Legal business name'), 'Northwind GmbH');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('The settings were not saved')).toBeTruthy();
    expect(
      screen.getByText('Your role does not allow this. Ask an owner or admin of the store.'),
    ).toBeTruthy();
  });

  it('asks before leaving with unsaved changes', async () => {
    const { user, router } = renderAdmin(`${SETTINGS}/general`);

    await user.type(await screen.findByLabelText('Legal business name'), 'Northwind GmbH');
    void router.navigate({ to: '/stores/$storeId', params: { storeId: IDS.store } });

    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay on this page' }));
    expect(router.state.location.pathname).toBe(`${SETTINGS}/general`);

    void router.navigate({ to: '/stores/$storeId', params: { storeId: IDS.store } });
    await user.click(await screen.findByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy();
  });

  it('is read-only without the permission to change settings', async () => {
    const api = fakeApi({
      getMe: () =>
        Promise.resolve(
          me({ stores: [storeOfMe({ permissions: ['store:read', 'settings:read'] })] }),
        ),
    });
    renderAdmin(`${SETTINGS}/general`, api);

    expect(
      await screen.findByText(
        'You can view these settings. Changing them needs a role with access to settings.',
      ),
    ).toBeTruthy();
    // The whole form is a disabled fieldset.
    expect(screen.getByLabelText('Store name').matches(':disabled')).toBe(true);
  });

  it('offers to try again when the settings cannot be loaded', async () => {
    const api = fakeApi({ getGeneralSettings: () => Promise.reject(problem(404)) });
    const { user } = renderAdmin(`${SETTINGS}/general`, api);

    expect(await screen.findByText('The settings could not be loaded')).toBeTruthy();
    api.getGeneralSettings.mockImplementation(() => Promise.resolve(GENERAL));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Store name')).toBeTruthy();
  });
});

describe('Settings → Staff & permissions', () => {
  it('lists members and open invitations, and the plan’s staff limit', async () => {
    renderAdmin(`${SETTINGS}/staff`);

    expect(await screen.findByText('Ada Lovelace (you)')).toBeTruthy();
    expect(screen.getByText('Grace Hopper')).toBeTruthy();
    expect(await screen.findByText('alan@example.com')).toBeTruthy();
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(
      screen.getByText('Your plan includes 3 staff accounts, and all are in use'),
    ).toBeTruthy();
  });

  it('invites someone with a role, and says when the address cannot be invited', async () => {
    const api = fakeApi({
      createInvitation: () => Promise.reject(problem(409, { meta: { reason: 'already_member' } })),
    });
    const { user } = renderAdmin(`${SETTINGS}/staff`, api);

    await user.click(await screen.findByRole('button', { name: 'Invite staff' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite someone to Northwind Lamps' });
    await user.type(within(dialog).getByLabelText('Email'), 'grace@example.com');
    await user.click(within(dialog).getByRole('combobox', { name: 'Role' }));
    await user.click(await screen.findByRole('option', { name: 'Analyst' }));
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));

    expect(await within(dialog).findByText('This person can open the store already.')).toBeTruthy();
    expect(api.createInvitation).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: { email: 'grace@example.com', roleId: IDS.analystRole },
      idempotencyKey: expect.any(String) as unknown,
    });

    api.createInvitation.mockImplementation(() =>
      Promise.resolve({ ...INVITATION, email: 'alan@example.com' }),
    );
    await user.clear(within(dialog).getByLabelText('Email'));
    await user.type(within(dialog).getByLabelText('Email'), 'alan@example.com');
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await screen.findByText('An invitation was sent to alan@example.com')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('checks the invitation before sending it', async () => {
    const { api, user } = renderAdmin(`${SETTINGS}/staff`);

    await user.click(await screen.findByRole('button', { name: 'Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Send invitation' }));

    expect(
      await within(dialog).findByText('Enter an email address like name@example.com.'),
    ).toBeTruthy();
    expect(within(dialog).getByText('Choose a role.')).toBeTruthy();
    expect(api.createInvitation).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('changes a member’s role, and explains the last owner', async () => {
    const api = fakeApi({
      updateMember: () => Promise.reject(problem(409, { meta: { reason: 'last_owner' } })),
    });
    const { user } = renderAdmin(`${SETTINGS}/staff`, api);

    await user.click(await screen.findByRole('button', { name: 'Change role of Ada Lovelace' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the role of Ada Lovelace' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Role' }));
    await user.click(await screen.findByRole('option', { name: 'Admin' }));
    await user.click(within(dialog).getByRole('button', { name: 'Change role' }));
    expect(
      await within(dialog).findByText(
        'A store always keeps one owner. Make someone else an owner first.',
      ),
    ).toBeTruthy();

    api.updateMember.mockImplementation(() =>
      Promise.resolve({
        ...MEMBERS.data[0]!,
        role: { id: IDS.adminRole, key: 'admin', name: 'Admin' },
      }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Change role' }));
    expect(await screen.findByText('The role of Ada Lovelace has changed')).toBeTruthy();
    expect(api.updateMember).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store, userId: IDS.user },
      body: { roleId: IDS.adminRole },
    });
  });

  it('removes a member after confirmation', async () => {
    const api = fakeApi({ removeMember: () => Promise.resolve(undefined) });
    const { user } = renderAdmin(`${SETTINGS}/staff`, api);

    await user.click(
      await screen.findByRole('button', { name: 'Remove Grace Hopper from the store' }),
    );
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Remove Grace Hopper from Northwind Lamps?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Remove member' }));

    expect(await screen.findByText('Grace Hopper was removed')).toBeTruthy();
    expect(api.removeMember).toHaveBeenCalledWith({
      params: { storeId: IDS.store, userId: IDS.otherUser },
    });
  });

  it('resends and revokes invitations', async () => {
    const api = fakeApi({
      resendInvitation: () => Promise.resolve(INVITATION),
      revokeInvitation: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(`${SETTINGS}/staff`, api);

    await user.click(
      await screen.findByRole('button', { name: 'Resend invitation to alan@example.com' }),
    );
    expect(await screen.findByText('A new invitation was sent to alan@example.com')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Revoke invitation to alan@example.com' }));
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Revoke the invitation to alan@example.com?',
    });
    await user.click(within(dialog).getByRole('button', { name: 'Revoke invitation' }));
    expect(await screen.findByText('The invitation to alan@example.com was revoked')).toBeTruthy();
    expect(api.revokeInvitation).toHaveBeenCalledWith({
      params: { storeId: IDS.store, invitationId: IDS.invitation },
    });
  });

  it('shows the empty state when no invitation is open', async () => {
    const api = fakeApi({
      listInvitations: () =>
        Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } }),
    });
    renderAdmin(`${SETTINGS}/staff`, api);

    expect(await screen.findByText('No open invitations')).toBeTruthy();
    expect(screen.getByText('2 of 3 staff accounts in use')).toBeTruthy();
  });
});

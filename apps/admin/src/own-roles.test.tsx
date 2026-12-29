import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const PAGE = `/stores/${IDS.store}/settings/staff`;

type Role = Answer<'listRoles'>['data'][number];

const role = (changes: Partial<Role> = {}): Role => ({
  id: 'role_01h455vb4pex5vsknk084sn09q',
  key: 'role_01h455vb4pex5vsknk084sn09q',
  name: 'Packer',
  kind: 'custom',
  permissions: ['store:read', 'orders:read', 'orders:fulfill'],
  ...changes,
});

const withRoles = (roles: Role[], overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    listRoles: () => Promise.resolve({ data: roles, page: { nextCursor: null, hasMore: false } }),
    ...overrides,
  });

describe('a store’s own roles (IDN-012; P8.7.1)', () => {
  it('are made of what was chosen, and named once', async () => {
    const api = withRoles([], {
      createRole: () =>
        Promise.reject(
          problem(422, {
            code: 'validation_error',
            errors: [{ path: 'name', code: 'name_taken', message: 'Taken.' }],
          }),
        ),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Create a role' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create a role' });
    const create = within(dialog).getByRole('button', { name: 'Create a role' });
    await user.click(create);
    expect(await within(dialog).findByText('Enter a name.')).toBeTruthy();
    expect(within(dialog).getByText('Choose at least one permission.')).toBeTruthy();
    expect(api.createRole).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Name'), 'Packer');
    const orders = within(dialog).getByRole('group', { name: 'Orders' });
    await user.click(within(orders).getByRole('checkbox', { name: 'Fulfill' }));
    await user.click(create);
    expect(await within(dialog).findByText('There is a role with this name already.')).toBeTruthy();

    api.createRole.mockImplementation(() => Promise.resolve(role()));
    await user.click(create);
    expect(await screen.findByText('The role Packer was saved')).toBeTruthy();
    expect(api.createRole).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: { name: 'Packer', permissions: ['orders:fulfill'] },
    });
  });

  it('are changed, and deleted once nobody has them', async () => {
    const api = withRoles([role()], {
      updateRole: () => Promise.resolve(role({ name: 'Shipping' })),
      deleteRole: () => Promise.reject(problem(409, { meta: { reason: 'role_in_use' } })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Packer' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Packer' });
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'Shipping');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The role Shipping was saved')).toBeTruthy();
    expect(api.updateRole).toHaveBeenCalledWith({
      params: { storeId: IDS.store, roleId: role().id },
      body: { name: 'Shipping', permissions: role().permissions },
    });

    await user.click(screen.getByRole('button', { name: 'Delete Packer' }));
    const question = await screen.findByRole('alertdialog', { name: 'Delete the role Packer?' });
    await user.click(within(question).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/Give them another one first/)).toBeTruthy();
  });

  it('that may do more than oneself are shown, not changed', async () => {
    const permissions = storeOfMe().permissions.filter((held) => held !== 'orders:refund');
    const api = withRoles([role({ permissions: ['store:read', 'orders:refund'] })], {
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ permissions })] })),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('Packer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit Packer' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create a role' }));
    const orders = within(await screen.findByRole('dialog')).getByRole('group', { name: 'Orders' });
    const refund = within(orders).getByRole<HTMLInputElement>('checkbox', { name: 'Refund' });
    expect(refund.disabled).toBe(true);
  });
});

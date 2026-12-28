import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { analystMe, fakeApi, IDS, me, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { ApiToken } from './api.ts';

const PAGE = `/stores/${IDS.store}/settings/api-tokens`;
const SECRET = `sbt_${'x'.repeat(39)}x7Qa`;

const token = (changes: Partial<ApiToken> = {}): ApiToken => ({
  id: 'tok_01h455vb4pex5vsknk084sn02q',
  name: 'Warehouse sync',
  permissions: ['products:read', 'inventory:write'],
  hint: 'x7Qa',
  createdBy: { userId: IDS.user, name: 'Ada Lovelace' },
  createdAt: '2026-12-01T10:00:00.000Z',
  lastUsedAt: null,
  expiresAt: null,
  previousSecretExpiresAt: null,
  ...changes,
});

const allowed = (hasAccess = true, changes: Parameters<typeof storeOfMe>[0] = {}) =>
  me({
    stores: [
      storeOfMe({
        entitlements: { ...storeOfMe().entitlements, 'api.access': hasAccess },
        ...changes,
      }),
    ],
  });

const withTokens = (tokens: ApiToken[], overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    getMe: () => Promise.resolve(allowed()),
    listApiTokens: () => Promise.resolve({ data: tokens }),
    ...overrides,
  });

describe('Settings → API tokens (API-004; P8-WP1)', () => {
  it('creates a token with what was chosen, and shows its secret once', async () => {
    const api = withTokens([], {
      createApiToken: () => Promise.resolve({ token: token(), secret: SECRET }),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('No API tokens yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create token' }));

    const dialog = await screen.findByRole('dialog', { name: 'Create token' });
    const create = within(dialog).getByRole('button', { name: 'Create token' });
    await user.click(create);
    expect(await within(dialog).findByText('Choose at least one permission.')).toBeTruthy();
    expect(api.createApiToken).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText('Name'), ' Warehouse sync ');
    const products = within(dialog).getByRole('group', { name: 'Products' });
    await user.click(within(products).getByRole('checkbox', { name: 'See' }));
    const inventory = within(dialog).getByRole('group', { name: 'Inventory' });
    await user.click(within(inventory).getByRole('checkbox', { name: 'Change' }));
    await user.click(create);

    const shown = await screen.findByRole('dialog', { name: 'Secret of Warehouse sync' });
    expect(within(shown).getByLabelText<HTMLInputElement>('Secret').value).toBe(SECRET);
    expect(api.createApiToken.mock.lastCall?.[0].body).toEqual({
      name: 'Warehouse sync',
      permissions: ['products:read', 'inventory:write'],
      expiresInDays: 365,
    });
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await user.click(within(shown).getByRole('button', { name: 'Copy' }));
    expect(copy).toHaveBeenCalledWith(SECRET);
    await user.click(within(shown).getByRole('button', { name: 'Done' }));
    expect(screen.queryByDisplayValue(SECRET)).toBeNull();
  });

  it('offers only what its maker may do, and keeps what a token has already', async () => {
    const limited = allowed(true, {
      permissions: storeOfMe().permissions.filter((each) => !each.startsWith('products:')),
    });
    const api = withTokens([token()], { getMe: () => Promise.resolve(limited) });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Edit Warehouse sync' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit Warehouse sync' });
    const products = within(dialog).getByRole('group', { name: 'Products' });
    const box = (name: string) =>
      within(products).getByRole<HTMLInputElement>('checkbox', { name });

    expect(box('See').disabled).toBe(false);
    expect(box('See').checked).toBe(true);
    expect(box('Change').disabled).toBe(true);
    // A life is chosen once, when the token is made.
    expect(within(dialog).queryByLabelText('Works for')).toBeNull();
  });

  it('rotates a token and says why it could not', async () => {
    const api = withTokens([token()], {
      rotateApiToken: () => Promise.reject(problem(409, { code: 'conflict' })),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Rotate Warehouse sync' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rotate Warehouse sync' });
    await user.click(within(dialog).getByRole('button', { name: 'Rotate' }));
    expect(await within(dialog).findByRole('alert')).toBeTruthy();

    api.rotateApiToken.mockResolvedValue({ token: token(), secret: SECRET });
    await user.click(within(dialog).getByRole('button', { name: 'Rotate' }));
    expect(await screen.findByDisplayValue(SECRET)).toBeTruthy();
    expect(api.rotateApiToken.mock.lastCall?.[0].body).toEqual({ overlapHours: 24 });
  });

  it('revokes a token after asking', async () => {
    const api = withTokens([token({ expiresAt: '2026-12-02T10:00:00.000Z' })], {
      revokeApiToken: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('Expired')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Rotate Warehouse sync' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Revoke Warehouse sync' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Warehouse sync?' });
    await user.click(within(dialog).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => {
      expect(api.listApiTokens).toHaveBeenCalledTimes(2);
    });
    expect(api.revokeApiToken).toHaveBeenCalledTimes(1);
  });

  it('shows what a token called, and what of it will go', async () => {
    const counts = { requests: 1_200, refused: 3, rateLimited: 0, failed: 0 };
    const api = withTokens([token()], {
      getApiTokenUsage: () =>
        Promise.resolve({
          from: '2026-11-29',
          to: '2026-12-28',
          days: [],
          operations: [
            {
              operationId: 'listThings',
              ...counts,
              lastUsedOn: '2026-12-28',
              deprecated: { since: '2026-12-01', sunset: '2027-12-01', replacedBy: 'listItems' },
            },
          ],
        }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Usage of Warehouse sync' }));
    const dialog = await screen.findByRole('dialog', { name: 'Usage of Warehouse sync' });
    expect(
      await within(dialog).findByText(/^“listThings” stops working on December 1, 2027/),
    ).toBeTruthy();
    expect(within(dialog).getByText('Use “listItems” instead.')).toBeTruthy();
    expect(within(dialog).getByRole('cell', { name: '1,200' })).toBeTruthy();
  });

  it('says when the plan has no API access, and keeps others out', async () => {
    renderAdmin(PAGE, withTokens([token()], { getMe: () => Promise.resolve(allowed(false)) }));
    expect(await screen.findByText('Your plan does not include API access')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create token' })).toBeNull();
    // Those it has can still be revoked.
    expect(await screen.findByRole('button', { name: 'Revoke Warehouse sync' })).toBeTruthy();
  });

  it('is not for a role without the permission', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(analystMe()) });
    renderAdmin(PAGE, api);
    await screen.findByRole('heading', { level: 1 });
    expect(api.listApiTokens).not.toHaveBeenCalled();
  });
});

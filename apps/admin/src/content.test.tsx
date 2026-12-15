import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { Answer } from './api.ts';
import {
  COLLECTION,
  fakeApi,
  IDS,
  MENU,
  PRODUCT,
  problem,
  storeOfMe,
  me,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const MENUS = `/stores/${IDS.store}/content/menus`;

/** What the API answers to a menu written from the editor's request. */
function savedMenu(
  body: { title: string; handle?: string | undefined; items?: readonly unknown[] | undefined },
  version: number,
): Answer<'getMenu'> {
  let next = 10;
  const withIds = (items: readonly unknown[]): Answer<'getMenu'>['items'] =>
    (items as Answer<'getMenu'>['items']).map((item) => ({
      ...item,
      id: `mi_01h455vb4pex5vsknk084sn${String((next += 1))}`,
      items: withIds(item.items),
    }));
  return {
    ...MENU,
    title: body.title,
    handle: body.handle ?? 'new-menu',
    items: withIds(body.items ?? []),
    version,
  };
}

describe('Content → Menus (P3.6.2)', () => {
  it('lists the store’s menus with their handles and item counts', async () => {
    renderAdmin(MENUS);

    const table = await screen.findByRole('table', { name: 'Menus' });
    expect(within(table).getByRole('link', { name: 'Main menu' })).toBeTruthy();
    expect(within(table).getByText('main-menu')).toBeTruthy();
    expect(within(table).getByText('footer')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add menu' })).toBeTruthy();
  });

  it('shows nested items with what they link to, the product and collection by title', async () => {
    const { api } = renderAdmin(`${MENUS}/${IDS.menu}`);

    expect(await screen.findByRole('heading', { name: 'Main menu' })).toBeTruthy();
    expect(await screen.findByText(`Collection · ${COLLECTION.title}`)).toBeTruthy();
    expect(await screen.findByText(`Product · ${PRODUCT.title}`)).toBeTruthy();
    expect(screen.getByText('Home page')).toBeTruthy();
    // One request per kind, by identifier.
    expect(api.listProducts).toHaveBeenCalledWith(
      {
        params: { storeId: IDS.store },
        query: expect.objectContaining({ ids: IDS.product }) as unknown,
      },
      expect.anything(),
    );
    expect(
      screen.getByRole('button', { name: 'Put Brass desk lamp under the item before it' }),
    ).toHaveProperty('disabled', true);
  });

  it('reorders, nests and adds items by keyboard-reachable buttons, then saves the whole menu', async () => {
    const api = fakeApi({
      replaceMenu: ({ body }) => Promise.resolve(savedMenu(body, 4)),
    });
    const { user } = renderAdmin(`${MENUS}/${IDS.menu}`, api);

    await user.click(await screen.findByRole('button', { name: 'Move Lamps earlier' }));
    await user.click(screen.getByRole('button', { name: 'Put Home under the item before it' }));
    await user.click(screen.getByRole('button', { name: 'Add item' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add item' });
    await user.type(within(dialog).getByLabelText('Title'), 'Help');
    await user.click(within(dialog).getByRole('radio', { name: 'Web address' }));
    await user.type(within(dialog).getByLabelText('Address'), '/pages/help');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Menu saved')).toBeTruthy();
    expect(api.replaceMenu).toHaveBeenCalledWith({
      params: { storeId: IDS.store, menuId: IDS.menu },
      body: {
        title: 'Main menu',
        handle: 'main-menu',
        items: [
          {
            title: 'Lamps',
            link: { type: 'collection', id: IDS.collection },
            items: [
              {
                title: 'Brass desk lamp',
                link: { type: 'product', id: IDS.product },
                items: [],
              },
              { title: 'Home', link: { type: 'home' }, items: [] },
            ],
          },
          { title: 'Help', link: { type: 'url', url: '/pages/help' }, items: [] },
        ],
      },
      expectedVersion: 3,
    });
  });

  it('refuses an address a link may not go to, in the dialog', async () => {
    const { user } = renderAdmin(`${MENUS}/${IDS.menu}`);

    await user.click(await screen.findByRole('button', { name: 'Edit Home' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit item' });
    await user.click(within(dialog).getByRole('radio', { name: 'Web address' }));
    await user.type(within(dialog).getByLabelText('Address'), 'javascript:alert(1)');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));

    expect(within(dialog).getByRole('alert').textContent).toContain('Enter a path starting with /');
  });

  it('creates a menu and opens it', async () => {
    const api = fakeApi({
      createMenu: ({ body }) => Promise.resolve(savedMenu(body, 1)),
    });
    const { user, router } = renderAdmin(`${MENUS}/new`, api);

    await user.type(await screen.findByLabelText('Title'), 'Legal');
    await user.click(screen.getByRole('button', { name: 'Create menu' }));

    expect(await screen.findByText('Menu created')).toBeTruthy();
    expect(api.createMenu).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: { title: 'Legal', items: [] },
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${MENUS}/${IDS.menu}`);
    });
  });

  it('offers to reload or overwrite when the menu changed since it was read', async () => {
    const current = { ...MENU, title: 'Main navigation', version: 5 };
    let calls = 0;
    const api = fakeApi({
      replaceMenu: ({ body, expectedVersion }) => {
        calls += 1;
        return calls === 1
          ? Promise.reject(problem(412, { code: 'version_conflict', current }))
          : Promise.resolve(savedMenu(body, expectedVersion + 1));
      },
    });
    const { user } = renderAdmin(`${MENUS}/${IDS.menu}`, api);

    await user.click(await screen.findByRole('button', { name: 'Remove Home' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this menu')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Overwrite' }));

    expect(await screen.findByText('Menu saved')).toBeTruthy();
    expect(api.replaceMenu).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedVersion: 5 }),
    );
  });

  it('links an item to a product chosen in the picker, titled after it', async () => {
    const api = fakeApi({ replaceMenu: ({ body }) => Promise.resolve(savedMenu(body, 4)) });
    const { user } = renderAdmin(`${MENUS}/${IDS.menu}`, api);

    await user.click(await screen.findByRole('button', { name: 'Add an item under Lamps' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add item' });
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(within(dialog).getByText('Enter a title.')).toBeTruthy();
    await user.click(within(dialog).getByRole('radio', { name: 'Product' }));
    await user.click(within(dialog).getByRole('button', { name: 'Choose a product' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose a product' });
    await user.click(await within(picker).findByText('Linen shade'));
    await user.click(within(picker).getByRole('button', { name: 'Choose' }));
    expect(within(dialog).getByLabelText<HTMLInputElement>('Title').value).toBe('Linen shade');
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Menu saved')).toBeTruthy();
    const [request] = api.replaceMenu.mock.calls[0]!;
    expect(request.body).toMatchObject({
      items: [
        { title: 'Home' },
        {
          title: 'Lamps',
          items: [
            { title: 'Brass desk lamp' },
            { title: 'Linen shade', link: { type: 'product', id: IDS.otherProduct }, items: [] },
          ],
        },
      ],
    });
  });

  it('deletes a menu after asking, at the version read', async () => {
    const api = fakeApi({ deleteMenu: () => Promise.resolve(undefined) });
    const { user, router } = renderAdmin(`${MENUS}/${IDS.menu}`, api);

    await user.click(await screen.findByRole('button', { name: 'Delete menu' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Main menu?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete menu' }));

    expect(await screen.findByText('Menu deleted')).toBeTruthy();
    expect(api.deleteMenu).toHaveBeenCalledWith({
      params: { storeId: IDS.store, menuId: IDS.menu },
      expectedVersion: 3,
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(MENUS);
    });
  });

  it('says when another menu has the handle', async () => {
    const api = fakeApi({
      replaceMenu: () =>
        Promise.reject(
          problem(409, {
            code: 'conflict',
            errors: [{ path: 'handle', code: 'taken', message: 'Another menu has this handle.' }],
          }),
        ),
    });
    const { user } = renderAdmin(`${MENUS}/${IDS.menu}`, api);

    const handle = await screen.findByLabelText('Handle');
    await user.clear(handle);
    await user.type(handle, 'footer');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Another menu has this handle. Choose another.')).toBeTruthy();
  });

  it('shows a menu without controls to a role that may only read it', async () => {
    const reader = me({
      stores: [storeOfMe({ permissions: ['store:read', 'content:read'] })],
    });
    renderAdmin(`${MENUS}/${IDS.menu}`, fakeApi({ getMe: () => Promise.resolve(reader) }));

    expect(await screen.findByText('You can view this menu but not change it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit Home' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete menu' })).toBeNull();
  });
});

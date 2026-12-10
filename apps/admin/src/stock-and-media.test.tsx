import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fakeApi, IDS, LEVEL, MEDIA, PRODUCT, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const STORE = `/stores/${IDS.store}`;

describe('Inventory (P2.6.4)', () => {
  it('saves counted quantities with a reason, at the location shown', async () => {
    const api = fakeApi({
      adjustInventory: () => Promise.resolve({ levels: [{ ...LEVEL, onHand: 12, available: 11 }] }),
    });
    const { user } = renderAdmin(`${STORE}/inventory`, api);

    const count = await screen.findByLabelText('Quantity on hand of Brass desk lamp');
    await user.clear(count);
    await user.type(count, '12');
    expect(screen.getByText('1 count changed')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save counts' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save 1 count' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Reason' }));
    await user.click(await screen.findByRole('option', { name: 'Received' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('1 count saved')).toBeTruthy();
    expect(api.adjustInventory).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: {
        locationId: IDS.location,
        reason: 'received',
        changes: [{ variantId: IDS.variant, onHand: 12 }],
      },
    });
  });

  it('points at a count that is not a whole number, and explains stock that is committed', async () => {
    const api = fakeApi({
      adjustInventory: () => Promise.reject(problem(409, { code: 'insufficient_stock' })),
    });
    const { user } = renderAdmin(`${STORE}/inventory`, api);

    const count = await screen.findByLabelText('Quantity on hand of Brass desk lamp');
    await user.clear(count);
    await user.type(count, '-1');
    await user.click(screen.getByRole('button', { name: 'Save counts' }));
    expect(screen.getByText('Enter a whole number of zero or more.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.clear(count);
    await user.type(count, '0');
    await user.click(screen.getByRole('button', { name: 'Save counts' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }),
    );
    expect(
      await screen.findByText(
        'A count is below what is committed to orders. Check the counts and try again.',
      ),
    ).toBeTruthy();
  });

  it('shows a variant’s history', async () => {
    const api = fakeApi({
      listInventoryMovements: () =>
        Promise.resolve({
          data: [
            {
              variantId: IDS.variant,
              locationId: IDS.location,
              kind: 'adjustment',
              onHandDelta: 5,
              committedDelta: 0,
              reason: 'received',
              reference: null,
              actor: { type: 'user', id: IDS.user },
              createdAt: '2026-12-02T10:00:00.000Z',
            },
          ],
          page: { nextCursor: null, hasMore: false },
        }),
    });
    const { user } = renderAdmin(`${STORE}/inventory`, api);

    await user.click(
      await screen.findByRole('button', { name: 'Stock history of Brass desk lamp' }),
    );
    const drawer = await screen.findByRole('dialog', { name: 'History of Brass desk lamp' });
    expect(await within(drawer).findByText('Received')).toBeTruthy();
    expect(within(drawer).getByText('+5')).toBeTruthy();
    expect(api.listInventoryMovements).toHaveBeenCalledWith(
      {
        params: { storeId: IDS.store },
        query: { limit: 25, variantId: IDS.variant, locationId: IDS.location },
      },
      expect.anything(),
    );
  });
});

describe('Media library (P2.6.5)', () => {
  it('lists files and saves alternative text with the version it read', async () => {
    const api = fakeApi({
      updateMedia: () => Promise.resolve({ ...MEDIA, alt: 'A brass lamp', version: 2 }),
    });
    const { user } = renderAdmin(`${STORE}/content/media`, api);

    expect(await screen.findByText('No alternative text')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /brass-lamp\.jpg/ }));
    const dialog = await screen.findByRole('dialog', { name: 'brass-lamp.jpg' });
    expect(within(dialog).getByText('245 kB')).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Alternative text'), 'A brass lamp');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Alternative text saved')).toBeTruthy();
    expect(api.updateMedia).toHaveBeenCalledWith({
      params: { storeId: IDS.store, mediaId: IDS.media },
      body: { alt: 'A brass lamp' },
      expectedVersion: 1,
    });
  });

  it('asks again before deleting a file that is in use', async () => {
    let calls = 0;
    const api = fakeApi({
      deleteMedia: () => {
        calls += 1;
        return calls === 1
          ? Promise.reject(problem(409, { meta: { reason: 'in_use', uses: 2 } }))
          : Promise.resolve(undefined);
      },
    });
    const { user } = renderAdmin(`${STORE}/content/media`, api);

    await user.click(await screen.findByRole('button', { name: /brass-lamp\.jpg/ }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete file' }));
    expect(await screen.findByText(/It is shown in 2 places/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete anyway' }));

    expect(await screen.findByText('“brass-lamp.jpg” deleted')).toBeTruthy();
    expect(api.deleteMedia).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store, mediaId: IDS.media },
      query: { confirm: 'true' },
      expectedVersion: 1,
    });
  });

  it('refuses a file that is not an image before uploading it', async () => {
    const { api } = renderAdmin(`${STORE}/content/media`);
    // As when a file is dropped in, past what the file dialog offers.
    const user = userEvent.setup({ applyAccept: false });

    const input = await screen.findByLabelText<HTMLInputElement>('Upload images');
    await user.upload(input, new File(['%PDF'], 'invoice.pdf', { type: 'application/pdf' }));

    expect(await screen.findByText('Not a supported image type')).toBeTruthy();
    expect(api.createMediaUpload).not.toHaveBeenCalled();
  });
});

describe('Settings → Locations (P2.6.5)', () => {
  it('lists where the store keeps stock', async () => {
    renderAdmin(`${STORE}/settings/locations`);

    const table = await screen.findByRole('table', { name: 'Locations' });
    expect(within(table).getByText('Main warehouse')).toBeTruthy();
    expect(within(table).getByText('Default')).toBeTruthy();
  });

  it('is in the settings list', async () => {
    const { user, router } = renderAdmin(`${STORE}/settings`);

    await user.click(
      await within(await screen.findByRole('main')).findByRole('link', { name: /Locations/ }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${STORE}/settings/locations`);
    });
  });
});

describe('Uploads (MED-001, MED-003)', () => {
  const slot = (id: string) => ({
    media: { ...MEDIA, id, status: 'pending' as const, image: null, filename: 'shade.png' },
    upload: {
      method: 'PUT' as const,
      url: 'https://storage.example/upload',
      headers: { 'content-type': 'image/png' },
      expiresAt: '2026-12-02T11:00:00.000Z',
    },
  });
  const png = () => new File(['png'], 'shade.png', { type: 'image/png' });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uploads in the product’s image picker, and the image joins the choice once ready', async () => {
    const put = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
    vi.stubGlobal('fetch', put);
    const uploaded = { ...MEDIA, id: IDS.otherMedia, filename: 'shade.png' };
    const api = fakeApi({
      createMediaUpload: () => Promise.resolve(slot(IDS.otherMedia)),
      completeMediaUpload: () =>
        Promise.resolve({ ...uploaded, status: 'processing', image: null }),
      getMedia: () => Promise.resolve(uploaded),
      updateProduct: () => Promise.resolve({ ...PRODUCT, version: 5 }),
    });
    const { user } = renderAdmin(`${STORE}/products/${IDS.product}`, api);

    await user.click(await screen.findByRole('button', { name: 'Add images' }));
    const picker = await screen.findByRole('dialog', { name: 'Choose images' });
    expect(
      await within(picker).findByRole<HTMLInputElement>('checkbox', {
        name: /brass-lamp\.jpg/,
      }),
    ).toHaveProperty('checked', true);
    await user.upload(within(picker).getByLabelText('Upload images'), png());

    expect(await within(picker).findByText('Ready', {}, { timeout: 3000 })).toBeTruthy();
    expect(put).toHaveBeenCalledWith('https://storage.example/upload', {
      method: 'PUT',
      headers: { 'content-type': 'image/png' },
      body: expect.any(File) as unknown,
    });
    await user.click(within(picker).getByRole('button', { name: 'Use 2 images' }));
    expect(await screen.findByRole('button', { name: 'Remove Image 2' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(api.updateProduct).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ media: [IDS.media, IDS.otherMedia] }) as unknown,
        }),
      );
    });
  });

  it('says when storage refuses a file, or the file cannot be used', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValue(new Response(null, { status: 200 })),
    );
    const api = fakeApi({
      createMediaUpload: () => Promise.resolve(slot(IDS.otherMedia)),
      completeMediaUpload: () =>
        Promise.resolve({ ...MEDIA, id: IDS.otherMedia, status: 'processing', image: null }),
      getMedia: () =>
        Promise.resolve({
          ...MEDIA,
          id: IDS.otherMedia,
          status: 'failed',
          failureReason: 'unreadable',
          image: null,
        }),
    });
    const { user } = renderAdmin(`${STORE}/content/media`, api);

    const input = await screen.findByLabelText('Upload images');
    await user.upload(input, png());
    expect(await screen.findByText('Something went wrong. Try again in a moment.')).toBeTruthy();
    await user.upload(input, png());
    expect(
      await screen.findByText('The file could not be used', {}, { timeout: 3000 }),
    ).toBeTruthy();
    expect(api.completeMediaUpload).toHaveBeenCalledTimes(1);
  });
});

import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  analystMe,
  EXPORT_JOB,
  fakeApi,
  IDS,
  IMPORT_JOB,
  me,
  STORE as STORE_BODY,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const STORE = `/stores/${IDS.store}`;

const UPLOAD = {
  method: 'PUT' as const,
  url: 'https://storage.test/bulk/input.csv?signature=1',
  headers: { 'content-type': 'text/csv', 'content-length': '20' },
  expiresAt: '2026-12-10T10:15:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Imports & exports (P2.7.5)', () => {
  it('lists jobs with their status, outcome and files', async () => {
    renderAdmin(`${STORE}/bulk-jobs`);

    const table = await screen.findByRole('table', { name: 'Imports & exports' });
    const [, running, done] = within(table).getAllByRole('row');
    if (running === undefined || done === undefined) throw new Error('two jobs expected');
    expect(within(running).getByText('Product export')).toBeTruthy();
    expect(within(running).getByText('Running')).toBeTruthy();
    // A product export counts products, each of which spans several rows of its file.
    expect(within(running).getByText('100 products')).toBeTruthy();
    expect(within(done).getByText('lamps.csv')).toBeTruthy();
    expect(
      within(done).getByText('12 created · 3 updated · 0 unchanged · 2 with problems'),
    ).toBeTruthy();
    expect(
      within(done)
        .getByRole('link', { name: 'Download the error report of Product import' })
        .getAttribute('href'),
    ).toBe(IMPORT_JOB.errorReport?.url);
  });

  it('counts a finished product export in products, and a stock export in rows', async () => {
    const finished = {
      ...EXPORT_JOB,
      status: 'succeeded' as const,
      progress: { current: 1, total: 1 },
      summary: { created: 1, updated: 0, unchanged: 0, failed: 0 },
    };
    const api = fakeApi({
      listBulkJobs: () =>
        Promise.resolve({
          data: [
            finished,
            {
              ...finished,
              id: IDS.job,
              kind: 'inventory_export' as const,
              summary: { created: 12, updated: 0, unchanged: 0, failed: 0 },
            },
          ],
          page: { nextCursor: null, hasMore: false },
        }),
    });
    renderAdmin(`${STORE}/bulk-jobs`, api);

    const table = await screen.findByRole('table', { name: 'Imports & exports' });
    const [, products, stock] = within(table).getAllByRole('row');
    if (products === undefined || stock === undefined) throw new Error('two jobs expected');
    expect(within(products).getByText('1 product')).toBeTruthy();
    expect(within(stock).getByText('Stock export')).toBeTruthy();
    expect(within(stock).getByText('12 rows')).toBeTruthy();
  });

  it('cancels a running job', async () => {
    const api = fakeApi({
      cancelBulkJob: () => Promise.resolve({ ...EXPORT_JOB, cancelRequested: true }),
    });
    const { user } = renderAdmin(`${STORE}/bulk-jobs`, api);

    await user.click(await screen.findByRole('button', { name: 'Cancel Product export' }));

    expect(api.cancelBulkJob).toHaveBeenCalledWith({
      params: { storeId: IDS.store, jobId: IDS.otherJob },
    });
    expect(await screen.findByText('The job stops after the rows it is working on.')).toBeTruthy();
  });

  it('checks a file with a dry run, shows what would change, then imports it', async () => {
    const api = fakeApi({
      createBulkJob: () =>
        Promise.resolve({ job: { ...IMPORT_JOB, status: 'awaiting_file' }, upload: UPLOAD }),
      startBulkJob: () => Promise.resolve({ ...IMPORT_JOB, status: 'queued' }),
      getBulkJob: () => Promise.resolve({ ...IMPORT_JOB, dryRun: true }),
    });
    const put = vi.fn(() => Promise.resolve(new Response(null, { status: 200 })));
    vi.stubGlobal('fetch', put);
    const { user, router } = renderAdmin(`${STORE}/products`, api);

    await user.click(await screen.findByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import products' });
    const file = new File(['Handle,Title\r\nlamp,Lamp\r\n'], 'lamps.csv', { type: 'text/csv' });
    await user.upload(within(dialog).getByLabelText('CSV file'), file);
    await user.click(within(dialog).getByRole('button', { name: 'Check file' }));

    expect(
      await within(dialog).findByText(
        'Would create 12 · would update 3 · 0 unchanged · 2 with problems',
      ),
    ).toBeTruthy();
    expect(
      within(dialog).getByText(
        '2 items have problems and will be left out. The error report says why.',
      ),
    ).toBeTruthy();
    expect(api.createBulkJob).toHaveBeenLastCalledWith({
      params: { storeId: IDS.store },
      body: {
        kind: 'product_import',
        file: { filename: 'lamps.csv', byteSize: file.size },
        dryRun: true,
      },
      idempotencyKey: expect.any(String) as unknown,
    });
    expect(put).toHaveBeenCalledWith(UPLOAD.url, {
      method: 'PUT',
      headers: UPLOAD.headers,
      body: file,
    });

    await user.click(within(dialog).getByRole('button', { name: 'Import' }));

    expect(await screen.findByText('Import started')).toBeTruthy();
    expect(api.createBulkJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: expect.objectContaining({ dryRun: false }) as unknown }),
    );
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${STORE}/bulk-jobs`);
    });
  });

  it('refuses a file that is not CSV before sending anything', async () => {
    const api = fakeApi();
    const { user } = renderAdmin(`${STORE}/inventory`, api);

    await user.click(await screen.findByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import stock' });
    await user.upload(
      within(dialog).getByLabelText('CSV file'),
      new File(['x'], 'stock.xlsx', { type: 'text/csv' }),
    );
    await user.click(within(dialog).getByRole('button', { name: 'Import without checking' }));

    expect(within(dialog).getByRole('alert').textContent).toBe('Choose a .csv file.');
    expect(api.createBulkJob).not.toHaveBeenCalled();
  });

  it('exports the products of the current view', async () => {
    const api = fakeApi({
      createBulkJob: () => Promise.resolve({ job: EXPORT_JOB, upload: null }),
    });
    const { user, router } = renderAdmin(`${STORE}/products?vendor=Lumen&status=active`, api);

    await user.click(await screen.findByRole('button', { name: 'Export' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export products' });
    expect(
      within(dialog).getByRole<HTMLInputElement>('radio', {
        name: 'The products in the current view',
      }).checked,
    ).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Export' }));

    expect(api.createBulkJob).toHaveBeenCalledWith({
      params: { storeId: IDS.store },
      body: { kind: 'product_export', filters: { vendor: 'Lumen', status: 'active' } },
      idempotencyKey: expect.any(String) as unknown,
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`${STORE}/bulk-jobs`);
    });
  });

  it('lets an analyst export but not import, nor cancel an import', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(analystMe()) });
    renderAdmin(`${STORE}/bulk-jobs`, api);

    expect(await screen.findByRole('button', { name: 'Export' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    // Exporting is reading: an analyst may stop an export of theirs.
    expect(await screen.findByRole('button', { name: 'Cancel Product export' })).toBeTruthy();
  });
});

describe('importing from another platform (P6.10.2)', () => {
  const answers = {
    createBulkJob: () =>
      Promise.resolve({ job: { ...IMPORT_JOB, status: 'awaiting_file' as const }, upload: UPLOAD }),
    startBulkJob: () => Promise.resolve({ ...IMPORT_JOB, status: 'queued' as const }),
    getBulkJob: () => Promise.resolve({ ...IMPORT_JOB, dryRun: true }),
  };

  async function chosen(csv: string, api: ReturnType<typeof fakeApi>) {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))),
    );
    const { user } = renderAdmin(`${STORE}/products`, api);
    await user.click(await screen.findByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import products' });
    await user.upload(within(dialog).getByLabelText('CSV file'), new File([csv], 'export.csv'));
    await user.click(within(dialog).getByRole('button', { name: 'Check file' }));
    return { user };
  }

  it('shows what a file of WooCommerce is read as, and sends what the merchant changed', async () => {
    const api = fakeApi(answers);
    const { user } = await chosen(
      'ID,Type,Name,Regular price,Purchase note,Marke,Attribute 1 name\n7,simple,Mug,9.50,Thanks,Harbor,Size\n',
      api,
    );
    const dialog = await screen.findByRole('dialog', { name: 'What the columns are' });
    expect(api.createBulkJob).not.toHaveBeenCalled();
    const readAs = (column: string) =>
      within(dialog).getByRole<HTMLSelectElement>('combobox', {
        name: `What “${column}” is read as`,
      });
    expect(
      within(dialog).getByRole<HTMLSelectElement>('combobox', { name: 'Where the file comes from' })
        .value,
    ).toBe('woocommerce');
    expect(readAs('Regular price').value).toBe('price');
    expect(readAs('Purchase note').value).toBe('');
    expect(within(dialog).getByText('Harbor')).toBeTruthy();
    expect(within(dialog).getByText(/The columns of 1 attribute are read together/)).toBeTruthy();

    // Without a name there is no product.
    await user.selectOptions(readAs('Name'), '');
    await user.click(within(dialog).getByRole('button', { name: 'Check file' }));
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'No column is read as “Title”. Choose the one that is.',
    );
    await user.selectOptions(readAs('Name'), 'title');
    await user.selectOptions(readAs('Marke'), 'vendor');
    await user.click(within(dialog).getByRole('button', { name: 'Check file' }));

    await waitFor(() => {
      expect(api.createBulkJob).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({
            kind: 'product_import',
            source: 'woocommerce',
            columns: { Name: 'title', Marke: 'vendor' },
            amountsIn: 'currency',
            dryRun: true,
          }) as unknown,
        }),
      );
    });
    // From what the check found, back to the columns.
    await user.click(await screen.findByRole('button', { name: 'What the columns are' }));
    expect(readAs('Marke').value).toBe('vendor');
  });

  it('asks what a file it does not know is, and refuses two columns for one field', async () => {
    const api = fakeApi(answers);
    const { user } = await chosen('Artikel,Name\nmug,Mug\n', api);
    const dialog = await screen.findByRole('dialog', { name: 'What the columns are' });
    expect(within(dialog).getByText('We do not know this file')).toBeTruthy();
    for (const column of ['Artikel', 'Name']) {
      await user.selectOptions(
        within(dialog).getByRole('combobox', { name: `What “${column}” is read as` }),
        'handle',
      );
    }
    await user.click(within(dialog).getByRole('button', { name: 'Import without checking' }));
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Two columns are read as “Handle (address)”. Leave one of them out.',
    );
    expect(api.createBulkJob).not.toHaveBeenCalled();
  });

  it('asks a store that sells in rials whether the prices are in toman', async () => {
    const api = fakeApi({
      ...answers,
      getStore: () => Promise.resolve({ ...STORE_BODY, currencyCode: 'IRR' }),
    });
    const { user } = await chosen('Type,Name,Regular price\nsimple,Mug,90000\n', api);
    const dialog = await screen.findByRole('dialog', { name: 'What the columns are' });
    await user.click(within(dialog).getByRole('radio', { name: 'Toman (ten rials each)' }));
    await user.click(within(dialog).getByRole('button', { name: 'Import without checking' }));
    await waitFor(() => {
      expect(api.createBulkJob).toHaveBeenCalledWith(
        expect.objectContaining({
          body: expect.objectContaining({ amountsIn: 'toman', dryRun: false }) as unknown,
        }),
      );
    });
  });

  it('says what is left to do once the products are in, the redirects among it', async () => {
    const api = fakeApi({
      listBulkJobs: () =>
        Promise.resolve({
          data: [
            {
              ...IMPORT_JOB,
              source: 'woocommerce',
              result: { ...IMPORT_JOB.errorReport!, url: 'https://storage.test/redirects.csv' },
            },
          ],
          page: { nextCursor: null, hasMore: false },
        }),
    });
    const { user } = renderAdmin(`${STORE}/bulk-jobs`, api);
    await user.click(await screen.findByRole('button', { name: 'What to do next' }));
    const dialog = await screen.findByRole('dialog', { name: 'After the import' });
    expect(within(dialog).getAllByRole('listitem')).toHaveLength(5);
    expect(
      within(dialog).getByRole('link', { name: 'Download the redirects' }).getAttribute('href'),
    ).toBe('https://storage.test/redirects.csv');
    expect(
      within(dialog).getByRole('link', { name: 'Go to redirects' }).getAttribute('href'),
    ).toContain(`${STORE}/content/redirects`);
  });
});

describe('exporting everything (DAT-002)', () => {
  it('says what the file holds, and starts the job', async () => {
    const api = fakeApi({
      createBulkJob: () =>
        Promise.resolve({ job: { ...EXPORT_JOB, kind: 'store_export' }, upload: null }),
    });
    const { user } = renderAdmin(`${STORE}/bulk-jobs`, api);
    await user.click(await screen.findByRole('button', { name: 'Export everything' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export everything in the store' });
    expect(within(dialog).getByText(/personal data of your customers/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Start the export' }));
    expect(await screen.findByText('The export has started')).toBeTruthy();
    expect(api.createBulkJob.mock.lastCall?.[0].body).toEqual({ kind: 'store_export' });
  });

  it('is offered only to who may read all of it', async () => {
    const permissions = storeOfMe().permissions.filter((name) => name !== 'customers:export');
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ permissions })] })),
    });
    renderAdmin(`/stores/${IDS.store}/bulk-jobs`, api);
    await screen.findByRole('heading', { name: 'Imports & exports' });
    expect(screen.queryByRole('button', { name: 'Export everything' })).toBeNull();
  });
});

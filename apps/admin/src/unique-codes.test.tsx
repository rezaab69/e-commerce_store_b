import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DISCOUNT, fakeApi, IDS, me, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';
import * as transfer from './bulk/transfer.ts';

const LETTER = { ...DISCOUNT, code: '', uniqueCodes: true, title: 'A letter to everybody' };
const PAGE = `/stores/${IDS.store}/discounts/${LETTER.id}`;
const BATCH: Answer<'createDiscountCodes'> = {
  id: 'dcb_01h455vb4pex5vsknk084sn02q',
  prefix: 'HELLO',
  codesCount: 250,
  usedCount: 3,
  createdAt: '2026-12-20T10:00:00.000Z',
};

const withBatches = (batches: (typeof BATCH)[], overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({
    getDiscount: () => Promise.resolve(LETTER),
    listDiscountCodeBatches: () => Promise.resolve({ data: batches }),
    ...overrides,
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('unique discount codes (DSC-007; P8.7.3)', () => {
  it('are generated, as many as a batch can hold', async () => {
    const api = withBatches([], { createDiscountCodes: () => Promise.resolve(BATCH) });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('No codes yet. Generate some to hand out.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Generate codes' }));
    const dialog = await screen.findByRole('dialog', { name: 'Generate codes' });
    const quantity = within(dialog).getByLabelText('How many');
    await user.clear(quantity);
    await user.type(quantity, '5001');
    await user.type(within(dialog).getByLabelText('Begin with'), 'hello');
    await user.click(within(dialog).getByRole('button', { name: 'Generate codes' }));
    expect(await within(dialog).findByText(/whole number, at most 5,000/)).toBeTruthy();

    await user.clear(quantity);
    await user.type(quantity, '250');
    await user.click(within(dialog).getByRole('button', { name: 'Generate codes' }));
    expect(await screen.findByText('The codes are ready to download')).toBeTruthy();
    expect(api.createDiscountCodes).toHaveBeenCalledWith({
      params: { storeId: IDS.store, discountId: LETTER.id },
      body: { quantity: 250, prefix: 'HELLO' },
    });
  });

  it('are downloaded with whether each was used, and withdrawn', async () => {
    const save = vi.spyOn(transfer, 'saveText').mockReturnValue(undefined);
    const api = withBatches([BATCH], {
      listDiscountCodes: () =>
        Promise.resolve({
          data: [
            { code: 'HELLO-AAAAAAAAAA', used: true },
            { code: 'HELLO-BBBBBBBBBB', used: false },
          ],
        }),
      withdrawDiscountCodes: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('250 codes, 3 used')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Download' }));
    await vi.waitFor(() => {
      expect(save).toHaveBeenCalledWith(
        'codes-hello-2026-12-20.csv',
        'Code,Used\r\nHELLO-AAAAAAAAAA,yes\r\nHELLO-BBBBBBBBBB,no\r\n',
      );
    });

    await user.click(screen.getByRole('button', { name: 'Withdraw' }));
    const question = await screen.findByRole('alertdialog', { name: 'Withdraw the unused codes?' });
    await user.click(within(question).getByRole('button', { name: 'Withdraw' }));
    expect(await screen.findByText('The unused codes no longer work')).toBeTruthy();
  });

  it('are only read by a role that may not change discounts', async () => {
    const permissions = storeOfMe().permissions.filter((held) => held !== 'discounts:write');
    const api = withBatches([BATCH], {
      getMe: () => Promise.resolve(me({ stores: [storeOfMe({ permissions })] })),
    });
    renderAdmin(PAGE, api);
    expect(await screen.findByRole('button', { name: 'Download' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Withdraw' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate codes' })).toBeNull();
  });
});

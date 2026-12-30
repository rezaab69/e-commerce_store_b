import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, ORDER } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Order } from './api.ts';

const PAGE = `/stores/${IDS.store}/orders/${ORDER.id}`;
const EUR = (amount: number) => ({ amount, currency: 'EUR' });

const PAID: Order = {
  ...ORDER,
  financialStatus: 'paid',
  transactions: [
    {
      id: 'txn_01h455vb4pex5vsknk084sn02q',
      kind: 'sale',
      status: 'success',
      provider: 'manual',
      providerRef: '',
      amount: EUR(5_250),
      processedAt: '2026-12-20T09:30:00.000Z',
    },
  ],
};

const DISPUTE: Order['disputes'][number] = {
  id: 'pdp_01h455vb4pex5vsknk084sn02q',
  status: 'needs_response',
  reason: 'not_received',
  amount: EUR(2_000),
  provider: 'manual',
  byHand: true,
  respondBy: null,
  openedAt: '2026-12-21T09:30:00.000Z',
  updatedAt: '2026-12-21T09:30:00.000Z',
  closedAt: null,
};

describe('disputes of an order (PAY-010)', () => {
  it('records one, and shows it', async () => {
    const api = fakeApi({
      getOrder: () => Promise.resolve(PAID),
      recordOrderDispute: () => Promise.resolve({ ...PAID, disputes: [DISPUTE], version: 9 }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Record a dispute' }));
    const dialog = await screen.findByRole('dialog', { name: 'Record a dispute' });
    const amount = within(dialog).getByLabelText('Disputed amount (EUR)');
    await user.clear(amount);
    await user.click(within(dialog).getByRole('button', { name: 'Save dispute' }));
    expect(await within(dialog).findByText('Enter an amount above zero.')).toBeTruthy();
    await user.type(amount, '20');
    await user.click(within(dialog).getByRole('combobox', { name: 'What the shopper says' }));
    await user.click(await screen.findByRole('option', { name: 'The order did not arrive' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save dispute' }));

    expect(await screen.findByText('The dispute was recorded')).toBeTruthy();
    expect(api.recordOrderDispute).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id },
      idempotencyKey: expect.any(String) as unknown,
      body: {
        reason: 'not_received',
        status: 'needs_response',
        respondBy: null,
        amount: { amount: 2_000 },
      },
    });
  });

  it('changes one that staff recorded', async () => {
    const api = fakeApi({
      getOrder: () => Promise.resolve({ ...PAID, disputes: [DISPUTE] }),
      updateOrderDispute: () => Promise.resolve({ ...PAID, disputes: [DISPUTE], version: 9 }),
    });
    const { user } = renderAdmin(PAGE, api);
    await user.click(await screen.findByRole('button', { name: 'Change dispute' }));
    const dialog = await screen.findByRole('dialog', { name: 'Change the dispute' });
    await user.click(within(dialog).getByRole('combobox', { name: 'Where it stands' }));
    await user.click(await screen.findByRole('option', { name: 'Decided for you' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save dispute' }));

    expect(await screen.findByText('The dispute was changed')).toBeTruthy();
    expect(api.updateOrderDispute).toHaveBeenCalledWith({
      params: { storeId: IDS.store, orderId: ORDER.id, disputeId: DISPUTE.id },
      body: { status: 'won', respondBy: null },
    });
  });

  it('leaves what a provider reports alone, and warns of its risk', async () => {
    const api = fakeApi({
      getOrder: () =>
        Promise.resolve({
          ...PAID,
          risk: { level: 'high', reasons: ['card_country'] },
          disputes: [{ ...DISPUTE, byHand: false }],
        }),
    });
    renderAdmin(PAGE, api);

    expect(
      await screen.findByText('The payment provider sees a high risk in this payment'),
    ).toBeTruthy();
    expect(screen.getByText(/card_country/)).toBeTruthy();
    expect(screen.getByText('The payment provider keeps this up to date.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Change dispute' })).toBeNull();
  });

  it('offers nothing for an order nobody paid', async () => {
    renderAdmin(PAGE, fakeApi({ getOrder: () => Promise.resolve(ORDER) }));

    expect(await screen.findByRole('heading', { name: 'Payment' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Record a dispute' })).toBeNull();
  });
});

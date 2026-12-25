import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, ORDER, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const PAGE = `/stores/${IDS.store}/orders/abandoned`;
const nothing = () => Promise.resolve({ data: [], page: { nextCursor: null, hasMore: false } });

describe('Orders → Abandoned checkouts (CHK-010, P6.3.3)', () => {
  it('says what was left, what became of the email, and the order it led to', async () => {
    renderAdmin(PAGE);
    const table = await screen.findByRole('table', { name: 'Abandoned checkouts' });
    const [, open, recovered] = within(table).getAllByRole('row');
    if (open === undefined || recovered === undefined) throw new Error('Two checkouts');

    expect(within(open).getByText('grace@example.com')).toBeTruthy();
    expect(within(open).getByText('Paper lantern · Large × 2')).toBeTruthy();
    expect(within(open).getByText('$53.00')).toBeTruthy();
    expect(within(open).getByText('Not sent: no consent to marketing')).toBeTruthy();
    expect(within(open).getByText('Not recovered')).toBeTruthy();

    expect(within(recovered).getByText('Ada Lovelace')).toBeTruthy();
    expect(within(recovered).getByText('Link opened')).toBeTruthy();
    expect(within(recovered).getByText('Recovered')).toBeTruthy();
    const order = within(recovered).getByRole('link', { name: ORDER.name });
    expect(order.getAttribute('href')).toBe(`/stores/${IDS.store}/orders/${ORDER.id}`);
  });

  it('is narrowed to a status, and says when nothing is left', async () => {
    const api = fakeApi({ listAbandonedCheckouts: nothing });
    const { user } = renderAdmin(PAGE, api);
    expect(await screen.findByText('No abandoned checkouts')).toBeTruthy();

    await user.click(screen.getByLabelText('Status'));
    await user.click(await screen.findByRole('option', { name: 'Recovered' }));
    expect(await screen.findByText('No checkouts match')).toBeTruthy();
    expect(api.listAbandonedCheckouts).toHaveBeenLastCalledWith(
      { params: { storeId: IDS.store }, query: { limit: 25, status: 'recovered' } },
      expect.anything(),
    );
  });

  it('can be tried again when it fails', async () => {
    const api = fakeApi({ listAbandonedCheckouts: () => Promise.reject(problem(422)) });
    const { user } = renderAdmin(PAGE, api);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.listAbandonedCheckouts.mockImplementation(nothing);
    await user.click(retry);
    await waitFor(() => {
      expect(screen.getByText('No abandoned checkouts')).toBeTruthy();
    });
  });
});

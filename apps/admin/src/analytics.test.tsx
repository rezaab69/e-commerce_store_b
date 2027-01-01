import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ENTITLEMENTS, fakeApi, IDS, me, OVERVIEW, problem, storeOfMe } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const PAGE = `/stores/${IDS.store}/analytics`;
const REPORT: Answer<'getAnalyticsReport'> = {
  report: 'sales_by_country',
  from: '2026-12-24',
  to: '2026-12-25',
  currency: 'USD',
  columns: [
    { name: 'country', type: 'country' },
    { name: 'orders', type: 'count' },
    { name: 'sales', type: 'money' },
  ],
  rows: [
    ['DE', 1_200, 150_000],
    [null, 1, 990],
  ],
  isTruncated: false,
};

const withReports = () => {
  const store = storeOfMe({ entitlements: { ...ENTITLEMENTS, 'analytics.reports': true } });
  return () => Promise.resolve(me({ stores: [store] }));
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Analytics → Dashboard (ANL-001, P6.4.3)', () => {
  it('shows the figures beside those of the days before', async () => {
    renderAdmin(PAGE);
    expect(await screen.findByText('1,500 USD')).toBeTruthy();
    expect(screen.getByText('50% more than before')).toBeTruthy();
    expect(screen.getByText('25% less than before')).toBeTruthy();
    expect(screen.getAllByText('3%')).toHaveLength(2);
    // No visits before, and so no rate either.
    expect(screen.getAllByText('No earlier data')).toHaveLength(2);
  });

  it('draws each day, and says it by arrow key and as a table', async () => {
    const { user } = renderAdmin(PAGE);
    const chart = await screen.findByRole('region', { name: 'Sales by day' });
    const slider = within(chart).getByRole('slider');
    expect(slider.getAttribute('aria-valuetext')).toBe('Dec 25, 2026: 900\u00a0USD');
    slider.focus();
    await user.keyboard('{ArrowLeft}');
    expect(slider.getAttribute('aria-valuetext')).toBe('Dec 24, 2026: 600\u00a0USD');
    await user.keyboard('{End}{ArrowRight}');
    expect(slider.getAttribute('aria-valuenow')).toBe('1');

    const table = within(chart).getByRole('table', { name: 'Sales by day', hidden: true });
    const rows = within(table).getAllByRole('row', { hidden: true });
    expect(rows.map((row) => row.textContent)).toEqual([
      'DayThis periodThe days before',
      'Dec 24, 2026600\u00a0USD400\u00a0USD',
      'Dec 25, 2026900\u00a0USD600\u00a0USD',
    ]);
  });

  it('shows how far visits came, what sold best, and where visits came from', async () => {
    renderAdmin(PAGE);
    const funnel = await screen.findByRole('region', { name: 'From visit to order' });
    expect(
      within(funnel)
        .getAllByRole('listitem')
        .map((step) => step.textContent),
    ).toEqual([
      'Visited100%400',
      'Viewed a product50%200',
      'Added to the cart12.5%50',
      'Started the checkout5%20',
      'Ordered3%12',
    ]);
    const products = screen.getByRole('region', { name: 'Top products' });
    expect(within(products).getByRole('link', { name: 'Paper lantern' })).toBeTruthy();
    expect(within(products).getByText('9 sold')).toBeTruthy();
    const sources = screen.getByRole('region', { name: 'Where visits came from' });
    expect(
      within(sources)
        .getAllByRole('listitem')
        .map((source) => source.textContent),
    ).toEqual(['Instagram260', 'Direct100', 'blog.example.org40']);
  });

  it('asks for the period that is chosen, and can be tried again', async () => {
    const api = fakeApi({ getAnalyticsOverview: () => Promise.reject(problem(422)) });
    const { user } = renderAdmin(`${PAGE}?from=2026-12-24&to=2026-12-25`, api);
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.getAnalyticsOverview.mockImplementation(() => Promise.resolve(OVERVIEW));
    await user.click(retry);
    expect(await screen.findByText('1,500 USD')).toBeTruthy();
    expect(api.getAnalyticsOverview).toHaveBeenLastCalledWith(
      { params: { storeId: IDS.store }, query: { from: '2026-12-24', to: '2026-12-25' } },
      expect.anything(),
    );
  });

  it('is summed up on Home', async () => {
    renderAdmin(`/stores/${IDS.store}`);
    const figures = await screen.findByRole('region', { name: 'The last seven days' });
    expect(await within(figures).findByText('1,500 USD')).toBeTruthy();
    expect(within(figures).getByRole('link', { name: 'Open the dashboard' })).toBeTruthy();
  });
});

describe('Analytics → Reports (ANL-002, P6.4.4)', () => {
  it('are listed, shown as a table and downloaded as a CSV file', async () => {
    const api = fakeApi({
      getMe: withReports(),
      getAnalyticsReport: () => Promise.resolve(REPORT),
    });
    const files: Blob[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => {
      files.push(file as Blob);
      return 'blob:report';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue(undefined);
    const { user } = renderAdmin(`${PAGE}/reports`, api);
    await user.click(await screen.findByRole('link', { name: 'Sales by country' }));

    const table = await screen.findByRole('table', { name: 'Sales by country' });
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
      // The heads within the cells are for a phone, where the rows are cards.
    ).toEqual([
      'CountryOrdersSales',
      'GermanyOrders1,200Sales1,500\u00a0USD',
      '–Orders1Sales9.90\u00a0USD',
    ]);
    await user.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(click).toHaveBeenCalledTimes(1);
    expect(await files[0]?.text()).toBe(
      'Country,Orders,Sales (USD)\r\nDE,1200,1500.00\r\n,1,9.90\r\n',
    );
  });

  it('are explained when the plan has none', async () => {
    const api = fakeApi();
    renderAdmin(`${PAGE}/reports/customers`, api);
    expect(await screen.findByText('Your plan has no reports')).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByText('Loading the report')).toBeNull();
    });
  });
});

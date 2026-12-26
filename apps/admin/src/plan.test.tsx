import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, problem, USAGE } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const STORE = `/stores/${IDS.store}`;

/** The store's usage with one meter as given. */
function usageWith(
  entitlement: string,
  changes: Partial<Answer<'getUsage'>['meters'][number]>,
): Answer<'getUsage'> {
  return {
    meters: USAGE.meters.map((meter) =>
      meter.entitlement === entitlement ? { ...meter, ...changes } : meter,
    ),
  };
}

describe('Settings → Plan (P7.1.3)', () => {
  it('shows each limit, how full it is and a word for it', async () => {
    renderAdmin(`${STORE}/settings/plan`);

    const products = await screen.findByRole('meter', { name: 'Products' });
    expect(products.getAttribute('aria-valuetext')).toBe('120 of 10,000');
    expect(screen.getByRole('meter', { name: 'File storage' }).getAttribute('aria-valuetext')).toBe(
      '1.2 GB of 10.7 GB',
    );
    const staff = screen.getByRole('meter', { name: 'Staff accounts' }).closest('li');
    expect(within(staff!).getByText('Full')).toBeTruthy();
    // Without a limit there is nothing to fill.
    expect(screen.queryByRole('meter', { name: 'Stores of your organization' })).toBeNull();
    expect(screen.getByText('2, no limit')).toBeTruthy();
  });

  it('says when the usage cannot be loaded, and tries again', async () => {
    const api = fakeApi({ getUsage: () => Promise.reject(problem(500)) });
    const { user } = renderAdmin(`${STORE}/settings/plan`, api);

    expect(await screen.findByText('The usage could not be loaded')).toBeTruthy();
    api.getUsage.mockImplementation(() => Promise.resolve(USAGE));
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('meter', { name: 'Products' })).toBeTruthy();
  });
});

describe('limits where something is added (BIL-006)', () => {
  it('warns on the products page near the limit, with the way to the plan', async () => {
    const api = fakeApi({
      getUsage: () =>
        Promise.resolve(usageWith('products.max', { used: 45, limit: 50, level: 'near' })),
    });
    renderAdmin(`${STORE}/products`, api);

    expect(await screen.findByText('Products: almost at your plan’s limit')).toBeTruthy();
    expect(screen.getByText(/^45 of 50\. Once it is full/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See your plan' }).getAttribute('href')).toBe(
      `${STORE}/settings/plan`,
    );
  });

  it('says in the media library that nothing is deleted when the plan has less room', async () => {
    const api = fakeApi({
      getUsage: () =>
        Promise.resolve(usageWith('storage.max_bytes', { limit: 1_000_000_000, level: 'over' })),
    });
    renderAdmin(`${STORE}/content/media`, api);

    expect(await screen.findByText('File storage: more than your plan allows')).toBeTruthy();
    expect(screen.getByText(/Everything stays as it is/)).toBeTruthy();
  });

  it('says nothing while there is room', async () => {
    const api = fakeApi();
    renderAdmin(`${STORE}/online-store/themes`, api);

    expect(await screen.findByRole('heading', { name: 'Themes', level: 1 })).toBeTruthy();
    expect(screen.queryByText(/your plan’s limit/)).toBeNull();
  });
});

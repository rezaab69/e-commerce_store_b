import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  analystMe,
  fakeApi,
  IDS,
  me,
  PAYMENT_METHODS,
  problem,
  storeOfMe,
} from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Policy } from './api.ts';

const LIST = `/stores/${IDS.store}/settings/policies`;
const params = { storeId: IDS.store, policyType: 'refund' };

const policy = (changes: Partial<Policy> = {}): Policy => ({
  type: 'refund',
  bodyHtml: '',
  isWritten: false,
  version: 1,
  updatedAt: null,
  ...changes,
});
const written = (bodyHtml: string, version: number) =>
  policy({ bodyHtml, version, isWritten: true, updatedAt: '2026-12-24T10:00:00.000Z' });

const TEMPLATE = { type: 'refund', bodyHtml: '<h2>Returns</h2><p>Within [30] days.</p>' } as const;

describe('Settings → Policies (CNT-005)', () => {
  it('lists each policy, and whether shoppers see it', async () => {
    const api = fakeApi({
      listPolicies: () =>
        Promise.resolve({
          data: [
            { type: 'refund', isWritten: true, updatedAt: '2026-12-24T10:00:00.000Z' },
            { type: 'privacy', isWritten: false, updatedAt: null },
          ],
        }),
    });
    renderAdmin(LIST, api);
    const refund = await screen.findByRole('link', { name: /Refund policy/ });
    expect(refund.getAttribute('href')).toBe(`${LIST}/refund`);
    expect(within(refund).getByText('Shown')).toBeTruthy();
    expect(within(refund).getByText(/Last changed/)).toBeTruthy();
    expect(
      within(screen.getByRole('link', { name: /Privacy policy/ })).getByText('Not written'),
    ).toBeTruthy();
  });

  it('starts with the template, warns of its gaps, and saves at the version read', async () => {
    const api = fakeApi({
      getPolicy: () => Promise.resolve(policy()),
      getPolicyTemplate: () => Promise.reject(problem(422)),
      replacePolicy: () => Promise.resolve(written(TEMPLATE.bodyHtml, 2)),
    });
    const { user } = renderAdmin(`${LIST}/refund`, api);
    const start = await screen.findByRole('button', { name: 'Use the starter template' });
    expect(screen.getByText(/not legal advice/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: /View in store/ })).toBeNull();
    await user.click(start);
    expect(await screen.findByText('The template could not be loaded')).toBeTruthy();

    api.getPolicyTemplate.mockImplementation(() => Promise.resolve(TEMPLATE));
    await user.click(start);
    expect(await screen.findByText(/text in square brackets\. Replace it/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use the starter template' })).toBeNull();
    expect(api.replacePolicy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Policy saved')).toBeTruthy();
    expect(api.replacePolicy).toHaveBeenCalledWith({
      params,
      body: { bodyHtml: TEMPLATE.bodyHtml },
      expectedVersion: 1,
    });
    const view = await screen.findByRole('link', { name: /View in store/ });
    expect(view.getAttribute('href')).toMatch(/\/policies\/refund$/);
  });

  it('asks which text to keep when somebody else saved one', async () => {
    const theirs = written('<p>Theirs</p>', 4);
    const api = fakeApi({
      getPolicy: () => Promise.resolve(policy()),
      getPolicyTemplate: () => Promise.resolve(TEMPLATE),
      replacePolicy: () => Promise.reject(problem(412, { current: theirs })),
    });
    const { user } = renderAdmin(`${LIST}/refund`, api);
    const use = await screen.findByRole('button', { name: 'Use the starter template' });
    await user.click(use);
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Someone else changed this policy')).toBeTruthy();

    api.replacePolicy.mockImplementation(() => Promise.reject(problem(500)));
    await user.click(screen.getByRole('button', { name: 'Save mine over it' }));
    expect(await screen.findByText('The policy was not saved')).toBeTruthy();
    expect(api.replacePolicy).toHaveBeenLastCalledWith({
      params,
      body: { bodyHtml: TEMPLATE.bodyHtml },
      expectedVersion: 4,
    });

    await user.click(screen.getByRole('button', { name: 'Reload theirs' }));
    expect(await screen.findByText('Theirs')).toBeTruthy();
    expect(screen.queryByText('Someone else changed this policy')).toBeNull();
  });

  it('can be read by a role that cannot change it', async () => {
    const store = storeOfMe({ permissions: ['store:read', 'content:read'] });
    const api = fakeApi({
      getMe: () => Promise.resolve(me({ stores: [store] })),
      getPolicy: () => Promise.resolve(policy()),
    });
    renderAdmin(`${LIST}/refund`, api);
    expect(await screen.findByText(/You can view this policy/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Use the starter template' })).toBeNull();
  });

  it('has no page for a policy there is not', async () => {
    const api = fakeApi();
    renderAdmin(`${LIST}/cookies`, api);
    expect(await screen.findByText('Page not found')).toBeTruthy();
    expect(api.getPolicy).not.toHaveBeenCalled();
  });
});

describe('the payment mode in the shell (PAY-006)', () => {
  const gateway = { ...PAYMENT_METHODS.zarinpal, enabled: true, mode: 'live' as const };
  const tone = async (label: string) =>
    (await screen.findByText(label)).closest('[data-slot="badge"]')?.getAttribute('data-tone');

  it.each([
    ['test', [], 'Test payments', 'warning'],
    ['live', [gateway], 'Live payments', 'success'],
    // Cash on delivery alone takes real money, and is no gateway.
    ['live', [{ ...PAYMENT_METHODS.cash, enabled: true }], 'No payment gateway', 'warning'],
    ['live', [{ ...gateway, enabled: false }], 'No payment gateway', 'warning'],
    [null, [], 'Payments not set up', 'warning'],
  ] as const)('of a store in %s mode with %o is “%s”, %s', async (mode, data, label, expected) => {
    renderAdmin(
      `/stores/${IDS.store}/settings`,
      fakeApi({
        getPaymentMode: () => Promise.resolve({ mode }),
        listPaymentProviders: () => Promise.resolve({ data: [...data] }),
      }),
    );
    expect(await tone(label)).toBe(expected);
  });

  it('has no color for a live store to somebody who may not see its methods', async () => {
    const api = fakeApi({
      getMe: () => Promise.resolve(analystMe()),
      getPaymentMode: () => Promise.resolve({ mode: 'live' }),
    });
    renderAdmin(`/stores/${IDS.store}/settings`, api);
    expect(await tone('Live payments')).toBe('neutral');
    expect(api.listPaymentProviders).not.toHaveBeenCalled();
  });
});

import { LEGAL_DOCUMENTS, LEGAL_VERSIONS } from '@sb/contracts';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, me, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';

const PENDING = [
  { document: 'terms', version: LEGAL_VERSIONS.terms, organizationId: null },
  { document: 'privacy', version: LEGAL_VERSIONS.privacy, organizationId: null },
  { document: 'dpa', version: LEGAL_VERSIONS.dpa, organizationId: IDS.organization },
] as const;

/** Who has these texts to accept until they did. */
function asked(accept: () => Promise<void> = () => Promise.resolve()) {
  let agreements: (typeof PENDING)[number][] = [...PENDING];
  return fakeApi({
    getMe: () => Promise.resolve(me({ agreements })),
    acceptAgreements: async () => {
      await accept();
      agreements = [];
    },
  });
}

describe('accepting the legal documents (DAT-003)', () => {
  it('comes before everything else, and opens the page that was asked for', async () => {
    const api = asked();
    const { router, user } = renderAdmin(`/stores/${IDS.store}/customers`, api);

    expect(await screen.findByRole('heading', { name: 'Before you go on' })).toBeTruthy();
    expect(screen.getByText('For Northwind, as its owner')).toBeTruthy();
    const terms = screen.getByRole('link', { name: 'Terms of service' });
    expect(terms.getAttribute('href')).toBe('/legal/terms');
    expect(terms.getAttribute('target')).toBe('_blank');

    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(screen.getByRole('alert').textContent).toBe('Please confirm that you accept them.');
    expect(api.acceptAgreements).not.toHaveBeenCalled();

    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Customers' })).toBeTruthy();
    expect(api.acceptAgreements).toHaveBeenCalledWith({ body: { agreements: [...PENDING] } });
    expect(router.state.location.pathname).toBe(`/stores/${IDS.store}/customers`);
  });

  it('asks again when a text changed meanwhile', async () => {
    const api = asked(() => Promise.reject(problem(409, { code: 'conflict' })));
    const { user } = renderAdmin(`/stores/${IDS.store}/customers`, api);
    await user.click(await screen.findByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Accept and continue' }));
    expect(await screen.findByText(/There is a newer version by now/)).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole('checkbox')).toHaveProperty('checked', false);
    });
  });

  it('can be left by signing out', async () => {
    const { router, user } = renderAdmin(`/stores/${IDS.store}/customers`, asked());
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe('/sign-in');
    });
  });
});

describe('the legal documents', () => {
  it.each(LEGAL_DOCUMENTS)('are open to everybody: %s', async (document) => {
    const api = fakeApi({ getMe: () => Promise.reject(problem(401, { code: 'unauthenticated' })) });
    renderAdmin(`/legal/${document.replaceAll('_', '-')}`, api);
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.getByText(/This text is a draft/)).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Legal documents' })).toBeTruthy();
  });

  it('are linked where an account is made', async () => {
    renderAdmin('/sign-up');
    const link = await screen.findByRole('link', { name: 'privacy policy' });
    expect(link.getAttribute('href')).toBe('/legal/privacy');
  });
});

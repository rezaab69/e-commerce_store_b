import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { analystMe, BILLING, BILLING_INVOICE, fakeApi, IDS, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';
import { openBankPage } from './plan/bank-page.ts';

const PAGE = `/stores/${IDS.store}/settings/plan`;

type Billing = Answer<'getBilling'>;

const withSubscription = (changes: Partial<Billing['subscription']>): Billing => ({
  ...BILLING,
  subscription: { ...BILLING.subscription, ...changes },
});

const ACTIVE = withSubscription({
  status: 'active',
  interval: 'month',
  trialEndsAt: null,
  currentPeriodStart: '2027-01-15T09:00:00.000Z',
  currentPeriodEnd: '2027-02-15T09:00:00.000Z',
});

vi.mock('./plan/bank-page.ts', () => ({ openBankPage: vi.fn() }));

afterEach(() => {
  vi.mocked(openBankPage).mockClear();
});

describe('Settings → Plan & billing (P7.2.6)', () => {
  it('shows the trial, and pays for a plan on the bank’s page', async () => {
    const api = fakeApi({
      changePlan: () => Promise.resolve({ ...BILLING, openInvoice: BILLING_INVOICE }),
    });
    const { user } = renderAdmin(PAGE, api);

    const current = await screen.findByRole('region', { name: 'Your plan' });
    expect(within(current).getByText('Trial')).toBeTruthy();
    expect(within(current).getByText('Your trial ends on January 15, 2027.')).toBeTruthy();

    await user.click(screen.getByRole('radio', { name: 'Yearly' }));
    await user.click(screen.getByRole('button', { name: 'Choose the Pro plan' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Choose the Pro plan?' });
    expect(await within(dialog).findByText(/^To pay now:/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Continue to payment' }));

    await waitFor(() => {
      expect(openBankPage).toHaveBeenCalledWith('https://bank.test/pay');
    });
    const body = { planId: BILLING.plans[2]?.id, interval: 'year' };
    expect(api.previewPlanChange.mock.calls[0]?.[0]).toMatchObject({ body });
    expect(api.changePlan.mock.calls[0]?.[0]).toMatchObject({ body });
    expect(api.payBillingInvoice.mock.calls[0]?.[0]).toMatchObject({
      params: { invoiceId: BILLING_INVOICE.id },
    });
  });

  it('says what waits for the end of the period, and what the smaller plan lacks', async () => {
    const api = fakeApi({
      getBilling: () => Promise.resolve(ACTIVE),
      previewPlanChange: () =>
        Promise.resolve({
          effect: 'at_period_end',
          startsAt: '2027-02-15T09:00:00.000Z',
          currency: 'IRR',
          subtotal: 0,
          tax: 0,
          credit: 0,
          due: 0,
          exceeded: ['products.max', 'staff.max'],
        }),
    });
    const { user } = renderAdmin(PAGE, api);

    await user.click(await screen.findByRole('button', { name: 'Choose the Starter plan' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(await within(dialog).findByText(/It starts on February 15, 2027/)).toBeTruthy();
    expect(within(dialog).getByText(/Products, Staff accounts\. Nothing is deleted/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Change plan' }));

    expect(await screen.findByText('Your plan is changed')).toBeTruthy();
    expect(openBankPage).not.toHaveBeenCalled();
  });

  it('asks once about the payment the browser comes back from, and says that it arrived', async () => {
    const api = fakeApi({
      getBilling: () => Promise.resolve({ ...BILLING, openInvoice: BILLING_INVOICE }),
      confirmBillingPayment: () => Promise.resolve({ outcome: 'paid', billing: ACTIVE }),
    });
    const { user } = renderAdmin(`${PAGE}?invoice=${BILLING_INVOICE.id}&Status=OK`, api);

    expect(await screen.findByText('Your payment has arrived')).toBeTruthy();
    expect(api.confirmBillingPayment).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Active')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.queryByText('Your payment has arrived')).toBeNull();
    });
  });

  it('says that nothing was paid when the merchant turned back, and offers to pay', async () => {
    const api = fakeApi({
      getBilling: () => Promise.resolve({ ...BILLING, openInvoice: BILLING_INVOICE }),
    });
    renderAdmin(`${PAGE}?invoice=${BILLING_INVOICE.id}&Status=NOK`, api);

    expect(await screen.findByText('Nothing was paid')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pay now' })).toBeTruthy();
    expect(api.confirmBillingPayment).not.toHaveBeenCalled();
  });

  it('can ask again when the bank has not said yet, or did not answer', async () => {
    const api = fakeApi({
      confirmBillingPayment: () => Promise.resolve({ outcome: 'pending', billing: BILLING }),
    });
    const { user } = renderAdmin(`${PAGE}?invoice=${BILLING_INVOICE.id}`, api);

    expect(await screen.findByText('The bank has not confirmed your payment yet')).toBeTruthy();
    api.confirmBillingPayment.mockImplementation(() => Promise.reject(problem(503)));
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('We could not check your payment')).toBeTruthy();
    api.confirmBillingPayment.mockImplementation(() =>
      Promise.resolve({ outcome: 'failed', billing: BILLING }),
    );
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('Nothing was paid')).toBeTruthy();
  });

  it('pays the invoice that waits, and stays when the bank does not answer', async () => {
    const api = fakeApi({
      getBilling: () =>
        Promise.resolve({
          ...ACTIVE,
          openInvoice: { ...BILLING_INVOICE, kind: 'renewal' as const },
        }),
      payBillingInvoice: () => Promise.reject(problem(503)),
    });
    const { user } = renderAdmin(PAGE, api);

    expect(await screen.findByText(/^Invoice SB-2027-000001: .* to pay$/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Pay now' }));
    expect(await screen.findByText('The bank’s page could not be opened')).toBeTruthy();
    expect(openBankPage).not.toHaveBeenCalled();
  });

  it('cancels at the end of the period, and takes it back', async () => {
    const canceled = { ...ACTIVE.subscription, cancelAtPeriodEnd: true };
    const api = fakeApi({
      getBilling: () => Promise.resolve(ACTIVE),
      cancelSubscription: () => Promise.resolve({ ...ACTIVE, subscription: canceled }),
      resumeSubscription: () => Promise.resolve(ACTIVE),
    });
    const { user } = renderAdmin(PAGE, api);

    await user.click(await screen.findByRole('button', { name: 'Cancel subscription' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/keeps everything until February 15, 2027/)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel subscription' }));

    expect(await screen.findByText('Ends on February 15, 2027 and will not renew.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Keep the subscription' }));
    expect(await screen.findByText(/^Renews on February 15, 2027/)).toBeTruthy();
  });

  it('lists the invoices and saves one as a file', async () => {
    const api = fakeApi();
    const { user } = renderAdmin(PAGE, api);

    const invoices = await screen.findByRole('region', { name: 'Invoices' });
    expect(await within(invoices).findByText('SB-2027-000001')).toBeTruthy();
    await user.click(
      within(invoices).getByRole('button', { name: 'Download invoice SB-2027-000001' }),
    );
    await waitFor(() => {
      expect(api.getBillingInvoiceDocument.mock.calls[0]?.[0]).toMatchObject({
        params: { invoiceId: BILLING_INVOICE.id },
        query: { locale: 'en' },
      });
    });
  });

  it('changes whom invoices are made out to', async () => {
    const api = fakeApi();
    const { user } = renderAdmin(PAGE, api);

    const name = await screen.findByRole('textbox', { name: 'Name of the business or person' });
    await user.clear(name);
    await user.type(name, 'Northwind Trading');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(api.updateBillingDetails.mock.calls[0]?.[0]).toMatchObject({
        body: { legalName: 'Northwind Trading', countryCode: 'IR' },
        expectedVersion: 1,
      });
    });
  });

  it('shows the usage alone to those who do not pay', async () => {
    const api = fakeApi({ getMe: () => Promise.resolve(analystMe()) });
    renderAdmin(PAGE, api);

    expect(await screen.findByRole('meter', { name: 'Products' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Your plan' })).toBeNull();
    expect(api.getBilling).not.toHaveBeenCalled();
  });
});

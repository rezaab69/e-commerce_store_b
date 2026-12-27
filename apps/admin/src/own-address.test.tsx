// The merchant's own sender address (NTF-003, P7.8.4) and the public form for reports (P7.8.3).
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { fakeApi, IDS, problem } from '../test/fake-api.ts';
import { renderAdmin } from '../test/render.tsx';
import type { Answer } from './api.ts';

const PATH = `/stores/${IDS.store}/settings/notifications`;

const SENDER: NonNullable<Answer<'getSenderAddress'>['sender']> = {
  address: 'hello@brand.com',
  domain: 'brand.com',
  status: 'pending',
  problem: 'missing',
  record: { name: 'sb1._domainkey.brand.com', value: 'v=DKIM1; k=rsa; p=abc' },
  advisedRecord: { name: '_dmarc.brand.com', value: 'v=DMARC1; p=none' },
  verifiedAt: null,
  lastCheckedAt: null,
};

const section = async () => {
  const heading = await screen.findByRole('heading', { name: 'Your own address' });
  const found = heading.closest('section');
  if (found === null) throw new Error('No section');
  return within(found);
};

describe('an address of one’s own (P7.8.4)', () => {
  it('is asked for, and answered with the record to create', async () => {
    let sender: typeof SENDER | null = null;
    const api = fakeApi({
      getSenderAddress: () => Promise.resolve({ sender }),
      setSenderAddress: ({ body }) => {
        if (body.address.endsWith('@gmail.com')) {
          return Promise.reject(
            problem(422, {
              errors: [{ path: 'address', code: 'mailbox_provider', message: 'No.' }],
            }),
          );
        }
        sender = SENDER;
        return Promise.resolve(SENDER);
      },
    });
    const { user } = renderAdmin(PATH, api);
    const own = await section();
    const field = await own.findByRole('textbox', { name: 'Email address' });
    await user.type(field, 'ada@gmail.com');
    await user.click(own.getByRole('button', { name: 'Use this address' }));
    expect(await own.findByText(/It takes a domain of your own/)).toBeTruthy();

    await user.clear(field);
    await user.type(field, 'hello@brand.com');
    await user.click(own.getByRole('button', { name: 'Use this address' }));
    expect(await own.findByText('Waiting for the record')).toBeTruthy();
    expect(own.getByText('v=DKIM1; k=rsa; p=abc')).toBeTruthy();
    expect(own.getByText('v=DMARC1; p=none')).toBeTruthy();
  });

  it('is looked for again, and given up after asking', async () => {
    const api = fakeApi({
      getSenderAddress: () => Promise.resolve({ sender: SENDER }),
      checkSenderAddress: () => Promise.resolve(SENDER),
      removeSenderAddress: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin(PATH, api);
    const own = await section();
    await user.click(await own.findByRole('button', { name: 'Look again' }));
    await waitFor(() => {
      expect(api.checkSenderAddress).toHaveBeenCalledTimes(1);
    });
    await user.click(own.getByRole('button', { name: 'Use our address again' }));
    const asking = await screen.findByRole('alertdialog');
    await user.click(within(asking).getByRole('button', { name: 'Stop using it' }));
    await waitFor(() => {
      expect(api.removeSenderAddress).toHaveBeenCalledTimes(1);
    });
  });

  it('says when it is in use, and when its record is gone', async () => {
    const verified = { ...SENDER, status: 'verified', advisedRecord: null } as const;
    const api = fakeApi({
      getSenderAddress: () => Promise.resolve({ sender: { ...verified, problem: null } }),
    });
    renderAdmin(PATH, api);
    const own = await section();
    expect(await own.findByText('Emails to shoppers come from hello@brand.com.')).toBeTruthy();
    expect(own.queryByText('v=DKIM1; k=rsa; p=abc')).toBeNull();
    cleanup();

    renderAdmin(PATH, fakeApi({ getSenderAddress: () => Promise.resolve({ sender: verified }) }));
    const later = await section();
    expect(await later.findByText(/Unless it comes back within a few hours/)).toBeTruthy();
    expect(later.getByText('v=DKIM1; k=rsa; p=abc')).toBeTruthy();
  });
});

describe('reporting a store (P7.8.3)', () => {
  it('takes a report from anybody', async () => {
    const api = fakeApi({
      getMe: () => Promise.reject(problem(401, { code: 'unauthenticated' })),
      reportAbuse: () => Promise.resolve(undefined),
    });
    const { user } = renderAdmin('/report-abuse?url=https://shop.example/lamp', api);
    const address = await screen.findByRole<HTMLInputElement>('textbox', {
      name: /Address of the page/,
    });
    expect(address.value).toBe('https://shop.example/lamp');
    await user.click(screen.getByRole('button', { name: 'Send the report' }));
    expect(await screen.findByText('Tell us what happened.')).toBeTruthy();
    expect(api.reportAbuse).not.toHaveBeenCalled();

    await user.type(screen.getByRole('textbox', { name: /What happened/ }), 'Nothing arrived.');
    await user.click(screen.getByRole('button', { name: 'Send the report' }));
    expect(await screen.findByText('Thank you. We have your report.')).toBeTruthy();
    expect(api.reportAbuse).toHaveBeenCalledWith({
      body: {
        url: 'https://shop.example/lamp',
        category: 'fraud',
        details: 'Nothing arrived.',
        reporterEmail: null,
      },
    });
  });
});

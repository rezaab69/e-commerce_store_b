// The conformance suite against Zibal's test account (P6-WP9 Verify): `pnpm test:providers`. Its
// merchant ID is public and shared by everybody, so nobody's account is used.
import { ZIBAL_TEST_MERCHANT } from '@sb/contracts';
import { money } from '@sb/core';

import { describeProviderConformance } from '../test-support/provider-conformance.ts';
import { ZibalProvider } from './zibal-provider.ts';

const TIMEOUT_MS = 20_000;
const account = { mode: 'test' as const, credentials: { merchantId: ZIBAL_TEST_MERCHANT } };

async function pageOf(url: string): Promise<string> {
  const page = await fetch(url, {
    // It sends nobody on who does not come from the merchant's site.
    headers: { referer: 'https://example.com/' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return page.text();
}

/** Follows the test page's link for the outcome, as a shopper would. */
async function pay(ref: string, outcome: 'approved' | 'declined'): Promise<void> {
  const page = await pageOf(`https://gateway.zibal.ir/start/${ref}`);
  const end = outcome === 'approved' ? '"' : String.raw`\?cancel=1"`;
  const link = new RegExp(`https://gateway\\.zibal\\.ir/redirect/[0-9a-f]+(?=${end})`).exec(page);
  if (link === null) throw new Error('The test page has no link to pay by');
  const done = await pageOf(outcome === 'approved' ? link[0] : `${link[0]}?cancel=1`);
  const expected = `success=${outcome === 'approved' ? '1' : '0'}`;
  if (!done.includes(expected)) throw new Error(`The test page does not lead back: ${expected}`);
}

describeProviderConformance(
  'Zibal’s test account',
  () => ({
    provider: new ZibalProvider(),
    account,
    // Everybody shares the test account: whoever else asks is nobody it knows.
    stranger: { mode: 'live', credentials: { merchantId: 'nobody-0000' } },
    amount: money(2_500_000, 'IRR'),
    otherAmount: money(2_400_000, 'IRR'),
    unknownRef: '999',
    pay,
    offline: new ZibalProvider(() => Promise.reject(new TypeError('fetch failed'))),
  }),
  // The shared merchant ID is its name, which is in the address of its page too.
  { timeout: 90_000, hasSecret: false },
);

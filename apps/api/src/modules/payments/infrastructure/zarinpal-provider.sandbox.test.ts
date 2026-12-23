// The conformance suite against Zarinpal's sandbox (P4-WP6 Verify): `pnpm test:providers`. The
// sandbox takes any UUID for a merchant, so nobody's account is used.
import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

import { money, type Result } from '@sb/core';

import type { ProviderFailure } from '../application/provider.ts';
import { describeProviderConformance } from '../test-support/provider-conformance.ts';
import { ZarinpalProvider } from './zarinpal-provider.ts';

const TIMEOUT_MS = 20_000;
const account = { mode: 'test' as const, credentials: { merchantId: randomUUID() } };
const stranger = { mode: 'test' as const, credentials: { merchantId: randomUUID() } };

/** The link a shopper would click; the sandbox's page sometimes comes without it, so reload. */
async function linkOf(ref: string, status: 'OK' | 'NOK'): Promise<string> {
  let answered = 0;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) await setTimeout(1_500);
    const page = await fetch(`https://sandbox.zarinpal.com/pg/StartPay/${ref}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    answered = page.status;
    const link = new RegExp(`https?://[^"']*status=${status}`).exec(await page.text())?.[0];
    if (link !== undefined) return link.replace(/^http:/, 'https:');
  }
  throw new Error(`The sandbox's page has no link for ${status}: ${String(answered)}`);
}

async function pay(ref: string, outcome: 'approved' | 'declined'): Promise<void> {
  const status = outcome === 'approved' ? 'OK' : 'NOK';
  const done = await fetch(await linkOf(ref, status), {
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const back = done.headers.get('location') ?? '';
  if (!back.includes(`Status=${status}`)) throw new Error('The sandbox did not send us back');
}

/**
 * The sandbox answers 500 now and then, which the adapter calls `unavailable`. The platform asks
 * again then, and so does this; every other answer passes as it is.
 */
class PatientZarinpal extends ZarinpalProvider {
  override create(...args: Parameters<ZarinpalProvider['create']>) {
    return again(() => super.create(...args));
  }
  override retrieve(...args: Parameters<ZarinpalProvider['retrieve']>) {
    return again(() => super.retrieve(...args));
  }
  override capture(...args: Parameters<ZarinpalProvider['capture']>) {
    return again(() => super.capture(...args));
  }
  override cancel(...args: Parameters<ZarinpalProvider['cancel']>) {
    return again(() => super.cancel(...args));
  }
  override held(...args: Parameters<ZarinpalProvider['held']>) {
    return again(() => super.held(...args));
  }
  override refund(...args: Parameters<ZarinpalProvider['refund']>) {
    return again(() => super.refund(...args));
  }
}

async function again<T>(
  ask: () => Promise<Result<T, ProviderFailure>>,
): Promise<Result<T, ProviderFailure>> {
  let answer = await ask();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (answer.ok || answer.error.kind !== 'unavailable') return answer;
    await setTimeout(1_500);
    answer = await ask();
  }
  return answer;
}

describeProviderConformance(
  'Zarinpal’s sandbox',
  () => ({
    provider: new PatientZarinpal(fetch),
    account,
    stranger,
    amount: money(2_500_000, 'IRR'),
    otherAmount: money(2_400_000, 'IRR'),
    unknownRef: `S${'0'.repeat(31)}zzzz`,
    pay,
    offline: new ZarinpalProvider(() => Promise.reject(new TypeError('fetch failed'))),
  }),
  // Any merchant can read and capture any payment of the sandbox (seen 2026-12-22); live answers -53.
  // Nothing here relies on it: a payment is only ever captured with its own store's credentials.
  // Its list of unverified payments is the same three from 2024 for everybody (seen 2026-12-23).
  { timeout: 90_000, separatesMerchants: false, listsHeld: false },
);

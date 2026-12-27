// The way from the site to a paying store against PostgreSQL and Valkey (P7.9.2): the emails that
// help a new store along, their link, and the steps of the funnel.
import { type ManualClock, manualClock, systemClock } from '@sb/core';
import { createSystemDatabase } from '@sb/db/system';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../test/api-harness.ts';
import type { EmailMessage } from '../runtime/email/email.ts';
import { createLogger } from '../runtime/logging/logger.ts';
import { OnboardingEmailProcessor, OnboardingRoundProcessor } from './onboarding.ts';
import { PlatformMetricsProcessor } from './platform-metrics.ts';

const DAY_MS = 86_400_000;
const { database, valkeyUrl } = inject('testServices');
const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const system = new Pool({ connectionString: database.system });
const valkey = new Redis(valkeyUrl);
const logger = createLogger({
  service: 'worker',
  level: 'silent',
  environment: 'test',
  version: '0',
});
const sent: EmailMessage[] = [];
let harness: Harness;
let round: OnboardingRoundProcessor;
let clock: ManualClock;

beforeAll(async () => {
  harness = await startHarness();
  clock = manualClock(systemClock.now().toISOString());
  round = new OnboardingRoundProcessor(systemDatabase.db, harness.env, clock, logger);
});

afterAll(async () => {
  await round.onApplicationShutdown();
  valkey.disconnect();
  await harness.close();
  await Promise.all([system.end(), systemDatabase.close()]);
});

const email = () =>
  new OnboardingEmailProcessor(
    systemDatabase.db,
    harness.env,
    {
      name: 'test',
      send: (message) => {
        sent.push(message);
        return Promise.resolve('1');
      },
      close: () => undefined,
    },
    clock,
  );

/** An owner whose address is proven: nobody else is written to. */
async function verifiedMerchant(label: string): Promise<Merchant> {
  const merchant = await harness.merchantWithStore(label);
  await system.query('UPDATE platform.users SET email_verified_at = now() WHERE email = $1', [
    merchant.email,
  ]);
  return merchant;
}

async function made({ storeUuid }: Merchant, daysAgo: number): Promise<void> {
  await system.query('UPDATE platform.stores SET created_at = $2 WHERE id = $1', [
    storeUuid,
    new Date(clock.now().getTime() - daysAgo * DAY_MS),
  ]);
}

async function stepsOf({ storeUuid }: Merchant): Promise<readonly string[]> {
  const { rows } = await system.query<{ step: string }>(
    'SELECT step FROM platform.onboarding_emails WHERE store_id = $1 ORDER BY queued_at, step',
    [storeUuid],
  );
  return rows.map(({ step }) => step);
}

describe('the emails of a new store (P7.9.2)', () => {
  it('come one after another, each once, while they are true', async () => {
    const merchant = await verifiedMerchant('onboarding-steps');
    await made(merchant, 1);
    await round.process();
    await round.process();
    expect(await stepsOf(merchant)).toEqual(['welcome']);

    clock.advance(1_000);
    await made(merchant, 3);
    await round.process();
    expect(await stepsOf(merchant)).toEqual(['welcome', 'first_product']);

    // Nobody is told days late what they needed then.
    const late = await verifiedMerchant('onboarding-late');
    await made(late, 20);
    await round.process();
    expect(await stepsOf(late)).toEqual([]);
  });

  it('are in the owner’s language, and are not sent when they came to nothing', async () => {
    const merchant = await verifiedMerchant('onboarding-persian');
    await harness.call('PATCH', '/auth/v1/preferences', {
      cookie: merchant.cookie,
      body: { locale: 'fa' },
    });
    const { storeUuid: storeId } = merchant;
    expect(await email().process({ storeId, step: 'first_product' })).toBe('sent');
    const message = sent.at(-1);
    expect(message?.to).toBe(merchant.email);
    expect(message?.html).toContain('dir="rtl"');
    expect(message?.text).toContain(`/stores/${merchant.storeId}/products/new`);

    await system.query('UPDATE platform.stores SET launched_at = now() WHERE id = $1', [storeId]);
    expect(await email().process({ storeId, step: 'launch' })).toBe('outdated');
    expect(await email().process({ storeId, step: 'first_order' })).toBe('sent');
  });

  it('go to nobody whose address is not proven', async () => {
    const { storeUuid: storeId } = await harness.merchantWithStore('onboarding-unproven');
    expect(await email().process({ storeId, step: 'welcome' })).toBe('outdated');
  });

  it('stop with the link at their end, and start again in the account', async () => {
    const merchant = await verifiedMerchant('onboarding-stop');
    const { storeUuid: storeId } = merchant;
    expect(await email().process({ storeId, step: 'welcome' })).toBe('sent');
    const token = /\/stop-emails#(\S+?)["\s]/.exec(`${sent.at(-1)?.text ?? ''}\n`)?.[1] ?? '';

    const stop = (value: string) =>
      harness.call('POST', '/auth/v1/preferences/stop-tips', { body: { token: value } });
    expect((await stop(`${token}x`)).status).toBe(404);
    expect((await stop(token)).status).toBe(204);
    expect((await stop(token)).status).toBe(204);
    expect(await email().process({ storeId, step: 'welcome' })).toBe('outdated');

    const preferences = await harness.call('PATCH', '/auth/v1/preferences', {
      cookie: merchant.cookie,
      body: { tips: true },
    });
    expect(preferences.body).toEqual({ locale: 'en', tips: true });
    expect(await email().process({ storeId, step: 'welcome' })).toBe('sent');
  });
});

describe('the funnel (P7.9.2)', () => {
  it('counts visits without an account, and follows the accounts of each day', async () => {
    const merchant = await verifiedMerchant('funnel');
    for (const step of ['site_visited', 'site_visited', 'sign_up_opened']) {
      const reply = await harness.call('POST', '/auth/v1/funnel-steps', { body: { step } });
      expect(reply.status).toBe(202);
    }
    // Made ten days ago, launched since.
    const day = new Date(clock.now().getTime() - 10 * DAY_MS).toISOString().slice(0, 10);
    await system.query(`UPDATE platform.users SET created_at = $2 WHERE email = $1`, [
      merchant.email,
      `${day}T12:00:00Z`,
    ]);
    await system.query('UPDATE platform.stores SET launched_at = now() WHERE id = $1', [
      merchant.storeUuid,
    ]);
    await new PlatformMetricsProcessor(systemDatabase.db, clock, logger, valkey).process();

    const { rows } = await system.query<{ day: string; metric: string; value: number }>(
      `SELECT day::text, metric, value::int FROM platform.daily_metrics WHERE metric LIKE 'funnel.%'`,
    );
    const on = (date: string) =>
      Object.fromEntries(
        rows.filter((row) => row.day === date).map((row) => [row.metric, row.value]),
      );
    expect(on(day)).toEqual({
      'funnel.verified': 1,
      'funnel.store_created': 1,
      'funnel.launched': 1,
      'funnel.first_order': 0,
      'funnel.subscribed': 0,
    });
    expect(on(clock.now().toISOString().slice(0, 10))).toMatchObject({
      'funnel.site_visited': 2,
      'funnel.sign_up_opened': 1,
    });
  });
});

describe('what the site shows (P7.9.1)', () => {
  it('names the plans and the themes on offer to everybody', async () => {
    const plans = await harness.call('GET', '/auth/v1/plans');
    expect(plans.status).toBe(200);
    expect(plans.body).toMatchObject({ trialDays: 14, trialPlan: expect.any(String) as string });

    const themes = await harness.call('GET', '/auth/v1/themes?locale=fa');
    expect(themes.status).toBe(200);
    const { data } = themes.body as { data: { slug: string; description: string }[] };
    expect(data.map(({ slug }) => slug)).toContain('base');
    expect(data[0]?.description).toMatch(/[\u0600-\u06ff]/);
  });
});

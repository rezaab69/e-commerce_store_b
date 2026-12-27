// The signals of abuse against PostgreSQL (P7.8.3; security §14): stores that stand out come into the
// console's queue once, and ordinary ones do not. With the public form, whose reports join them.
import { randomUUID } from 'node:crypto';

import { createUuidV7Generator, manualClock, systemClock } from '@sb/core';
import { createSystemDatabase } from '@sb/db/system';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../test/api-harness.ts';
import { createLogger } from '../runtime/logging/logger.ts';
import { TrustSignalsProcessor } from './trust-signals.ts';

const { database } = inject('testServices');
const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'test',
  maxConnections: 1,
  onIdleError: () => undefined,
});
const system = new Pool({ connectionString: database.system });
const logger = createLogger({
  service: 'worker',
  level: 'silent',
  environment: 'test',
  version: '0',
});
let harness: Harness;
let odd: Merchant;
let plain: Merchant;

beforeAll(async () => {
  harness = await startHarness();
  odd = await harness.merchantWithStore('signals-odd');
  plain = await harness.merchantWithStore('signals-plain');
  // Every test signs in from 127.0.0.1, which looks like many accounts from one address.
  await signsInFrom('198.51.100.1', odd);
  await signsInFrom('198.51.100.2', plain);
});

async function signsInFrom(ip: string, { email }: Merchant): Promise<void> {
  await system.query(
    `UPDATE platform.sign_ins SET ip = $1
      WHERE user_id = (SELECT id FROM platform.users WHERE email = $2)`,
    [ip, email],
  );
}

afterAll(async () => {
  await harness.close();
  await Promise.all([system.end(), systemDatabase.close()]);
});

const look = () =>
  new TrustSignalsProcessor(
    systemDatabase.db,
    harness.env,
    manualClock(systemClock.now().toISOString()),
    createUuidV7Generator(),
    logger,
  ).process();

interface Report {
  readonly category: string;
  readonly source: string;
  readonly url: string;
  readonly details: string;
  readonly signal_key: string | null;
}

async function reportsOf({ storeUuid }: Merchant): Promise<readonly Report[]> {
  const { rows } = await system.query<Report>(
    `SELECT category, source, url, details, signal_key
       FROM platform.abuse_reports WHERE store_id = $1 ORDER BY signal_key`,
    [storeUuid],
  );
  return rows;
}

async function emails({ storeUuid }: Merchant, status: string, count: number): Promise<void> {
  await system.query(
    `INSERT INTO tenant.email_messages
       (store_id, id, type, is_test, dedupe_key, to_email, status, attempts, sent_at, created_at,
        updated_at)
     SELECT $1, gen_random_uuid(), 'order_confirmation', false, gen_random_uuid()::text,
            'ada@example.com', $2, 1, now(), now(), now()
       FROM generate_series(1, $3)`,
    [storeUuid, status, count],
  );
}

describe('signals of abuse (P7.8.3)', () => {
  it('says nothing about an ordinary store', async () => {
    await emails(plain, 'sent', 50);
    await emails(plain, 'complained', 1);
    await look();
    expect(await reportsOf(plain)).toEqual([]);
  });

  it('reports a borrowed name, a throwaway mailbox and unwanted email, each once', async () => {
    await system.query('UPDATE platform.stores SET name = $2, updated_at = now() WHERE id = $1', [
      odd.storeUuid,
      'Zarinpal Support',
    ]);
    await system.query('UPDATE platform.users SET email = $2 WHERE email = $1', [
      odd.email,
      `${randomUUID()}@mailinator.com`,
    ]);
    await emails(odd, 'sent', 100);
    await emails(odd, 'complained', 5);

    expect((await look()).filed).toBeGreaterThanOrEqual(3);
    const reports = await reportsOf(odd);
    expect(reports.map(({ category }) => category).toSorted()).toEqual([
      'fraud',
      'phishing',
      'spam',
    ]);
    for (const { source, url } of reports) {
      expect(source).toBe('signal');
      expect(url).toContain(odd.handle);
    }
    // The address itself is not copied into the report.
    expect(reports.map(({ details }) => details).join(' ')).toContain('(@mailinator.com)');

    await look();
    expect(await reportsOf(odd)).toHaveLength(3);
  });

  it('reports the stores of many new accounts from one address', async () => {
    const crowd: Merchant[] = [];
    for (let nth = 0; nth < 5; nth += 1) {
      crowd.push(await harness.merchantWithStore(`signals-crowd-${String(nth)}`));
    }
    for (const each of crowd.slice(1)) await signsInFrom('198.51.100.3', each);
    await signsInFrom('198.51.100.4', crowd[0] ?? odd);
    await look();
    expect((await Promise.all(crowd.map(reportsOf))).flat()).toEqual([]);

    await signsInFrom('198.51.100.3', crowd[0] ?? odd);
    await look();
    const reports = (await Promise.all(crowd.map(reportsOf))).flat();
    expect(reports).toHaveLength(5);
    expect(reports[0]?.details).toContain('one of 5 accounts');
  }, 60_000);
});

describe('the form for everybody (P7.8.3)', () => {
  const report = (url: string) =>
    harness.call('POST', '/auth/v1/abuse-reports', {
      body: { category: 'counterfeit', url, details: 'These are copies of our lamps.' },
    });

  it('puts a report into the queue, and answers the same for any address', async () => {
    const page = `http://${plain.handle}.${harness.env.STORES_DOMAIN}/products/lamp`;
    const replies = [await report(page), await report('https://nobody.example/')];
    expect(replies.map(({ status }) => status)).toEqual([202, 202]);
    expect(replies.map(({ text }) => text)).toEqual(['', '']);
    expect(await reportsOf(plain)).toMatchObject([
      { source: 'public', category: 'counterfeit', url: page, signal_key: null },
    ]);
  });

  it('takes only a few from one address', async () => {
    const statuses: number[] = [];
    for (let nth = 0; nth < 8; nth += 1) statuses.push((await report('https://a.example/')).status);
    expect(statuses).toContain(429);
  });
});

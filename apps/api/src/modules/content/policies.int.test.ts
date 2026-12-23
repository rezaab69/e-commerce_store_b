// Policies end to end (P4-WP11, CNT-005): the merchant begins with a template, saves at the version
// they read, and shoppers read the policies that have text, and only those.
import { etagOf, PUBLISHABLE_KEY_HEADER } from '@sb/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';

const { database } = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let other: Merchant;

function admin(owner: Merchant, method: string, suffix: string, body?: unknown, version?: number) {
  return harness.call(method, `/admin/v1/stores/${owner.storeId}${suffix}`, {
    cookie: owner.cookie,
    ...(body === undefined ? {} : { body }),
    ...(version === undefined ? {} : { headers: { 'if-match': etagOf(version) } }),
  });
}

async function shopOf(owner: Merchant): Promise<(path: string) => ReturnType<Harness['call']>> {
  const created = await admin(owner, 'POST', '/publishable-keys', { name: 'Shop' });
  expect(created.status, created.text).toBe(201);
  const headers = { [PUBLISHABLE_KEY_HEADER]: String(created.body.key) };
  return (path) => harness.call('GET', `/storefront/v1${path}`, { headers });
}

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  merchant = await harness.merchantWithStore('policies');
  other = await harness.merchantWithStore('policies-rival');
});

afterAll(async () => {
  await harness.close();
  await system.end();
});

describe('policies (CNT-005)', () => {
  it('start empty, and shoppers see none', async () => {
    const list = await admin(merchant, 'GET', '/policies');
    expect(list.status, list.text).toBe(200);
    expect(list.body.data).toEqual(
      ['refund', 'privacy', 'terms', 'shipping'].map((type) => ({
        type,
        isWritten: false,
        updatedAt: null,
      })),
    );

    const shop = await shopOf(merchant);
    expect((await shop('/store')).body.policies).toEqual([]);
    expect((await shop('/policies/refund')).status).toBe(404);
    expect((await shop('/policies/cookies')).status).toBe(404);
  });

  it('go from the template to the shop, for this store only', async () => {
    const template = await admin(merchant, 'GET', '/policies/refund/template');
    expect(template.status, template.text).toBe(200);
    expect(template.body.bodyHtml).toContain(merchant.storeName);

    const read = await admin(merchant, 'GET', '/policies/refund');
    expect(read.headers.get('etag')).toBe(etagOf(1));
    const saved = await admin(
      merchant,
      'PUT',
      '/policies/refund',
      { bodyHtml: `${String(template.body.bodyHtml)}<script>alert(1)</script>` },
      1,
    );
    expect(saved.status, saved.text).toBe(200);
    expect(saved.body).toMatchObject({
      type: 'refund',
      isWritten: true,
      version: 2,
      bodyHtml: template.body.bodyHtml,
    });

    const shop = await shopOf(merchant);
    expect((await shop('/store')).body.policies).toEqual(['refund']);
    expect((await shop('/policies/refund')).body).toEqual({
      type: 'refund',
      bodyHtml: template.body.bodyHtml,
      updatedAt: saved.body.updatedAt,
    });
    const rival = await shopOf(other);
    expect((await rival('/store')).body.policies).toEqual([]);
    expect((await rival('/policies/refund')).status).toBe(404);

    const { rows } = await system.query<{ data: { policyType: string } }>(
      `select payload as data from platform.outbox_events
       where store_id = $1 and type = 'policy.updated'`,
      [merchant.storeUuid],
    );
    expect(rows.map(({ data }) => data.policyType)).toEqual(['refund']);
  });

  it('keep the first of two people who write one at once', async () => {
    const answers = await Promise.all(
      ['First', 'Second'].map((text) =>
        admin(merchant, 'PUT', '/policies/terms', { bodyHtml: `<p>${text}</p>` }, 1),
      ),
    );
    expect(answers.map(({ status }) => status).toSorted((a, b) => a - b)).toEqual([200, 412]);
    const [won, lost] = [200, 412].map((code) => answers.find(({ status }) => status === code));
    expect(lost?.body).toMatchObject({ code: 'version_conflict' });
    expect(lost?.text).toContain(String(won?.body.bodyHtml));
  });

  it('leave the shop when their text is emptied', async () => {
    const taken = await admin(merchant, 'PUT', '/policies/terms', { bodyHtml: '<p> </p>' }, 2);
    expect(taken.body).toMatchObject({ isWritten: false, bodyHtml: '', version: 3 });
    const shop = await shopOf(merchant);
    expect((await shop('/store')).body.policies).toEqual(['refund']);
    expect((await shop('/policies/terms')).status).toBe(404);
  });

  it('are changed only with If-Match', async () => {
    const without = await admin(merchant, 'PUT', '/policies/privacy', { bodyHtml: '<p>x</p>' });
    expect(without.status).toBe(428);
  });
});

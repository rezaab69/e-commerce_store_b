// The Verify of P8-WP5, against PostgreSQL and Valkey: a partner sends an app, the platform's staff
// accept it in the console, and a merchant of another organization finds it, installs it through
// the consent of the admin, and adds and publishes a listed theme, each step from what the one
// before it showed.
import { createHash } from 'node:crypto';

import { decodeTypeId } from '@sb/core';
import { createSystemDatabase } from '@sb/db/system';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../test/api-harness.ts';
import { type StaffMember, staffMember } from '../../test/console-staff.ts';
import { makePartner } from '../../test/partner-theme.ts';
import type { EmailMessage } from '../runtime/email/email.ts';
import { ReviewDecisionProcessor } from './review-emails.ts';

const { database } = inject('testServices');
const REDIRECT = 'https://loyalty.example.com/callback';
const VERIFIER = 'v'.repeat(43);
const LISTING = {
  tagline: 'Points for every order',
  description: 'Shoppers collect points.\n\nFree for 100 orders a month.',
  category: 'marketing',
  installUrl: 'https://loyalty.example.com/install?from=marketplace',
  supportEmail: 'help@example.com',
  privacyUrl: 'https://loyalty.example.com/privacy',
};

let harness: Harness;
let system: Pool;
let partner: Merchant;
let merchant: Merchant;
let reviewer: StaffMember;
let app: { readonly id: string; readonly secret: string };

const systemDatabase = createSystemDatabase({
  url: database.system,
  applicationName: 'marketplace-test',
  maxConnections: 1,
  onIdleError: () => undefined,
});

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: database.system });
  partner = await harness.merchantWithStore('app-maker');
  merchant = await harness.merchantWithStore('app-user');
  await makePartner(harness, system, partner);
  reviewer = await staffMember(harness, system, 'trust_safety');
}, 120_000);

beforeEach(() => harness.resetRateLimits());

afterAll(async () => {
  await harness.close();
  await Promise.all([system.end(), systemDatabase.close()]);
});

const store = (method: string, suffix: string, body?: unknown, who = merchant) =>
  harness.call(method, `/admin/v1/stores/${who.storeId}${suffix}`, {
    cookie: who.cookie,
    ...(body === undefined ? {} : { body }),
  });

const maker = (method: string, suffix: string, body?: unknown) =>
  harness.call(method, `/admin/v1/organizations/${partner.organizationId}${suffix}`, {
    cookie: partner.cookie,
    ...(body === undefined ? {} : { body }),
  });

const desk = (method: string, suffix: string, body?: unknown) =>
  harness.call(method, `/platform/v1/app-submissions${suffix}`, {
    cookie: reviewer.console,
    ...(body === undefined ? {} : { body }),
  });

const request = (scope = '') => ({
  clientId: app.id,
  redirectUri: REDIRECT,
  codeChallenge: createHash('sha256').update(VERIFIER).digest('base64url'),
  codeChallengeMethod: 'S256',
  scope,
  state: 'xyz',
});

const consent = (scope = '', who = merchant) =>
  store(
    'GET',
    `/app-authorizations?${String(new URLSearchParams(request(scope)))}`,
    undefined,
    who,
  );

const found = async (query = '') => {
  const reply = await store('GET', `/marketplace/apps${query}`);
  expect(reply.status, reply.text).toBe(200);
  return (reply.body.data as { appId: string }[]).filter(({ appId }) => appId === app.id);
};

/** Whom the worker writes to about the last submission, and what. */
async function emailAbout(submissionId: string): Promise<EmailMessage | undefined> {
  const sent: EmailMessage[] = [];
  const processor = new ReviewDecisionProcessor(
    systemDatabase.db,
    { ADMIN_URL: 'https://admin.example.com' },
    {
      name: 'fake',
      send: (message) => {
        sent.push(message);
        return Promise.resolve('<1@example.com>');
      },
      close: () => undefined,
    },
  );
  const id = decodeTypeId('asub', submissionId);
  if (!id.ok) throw new Error(`not an id: ${submissionId}`);
  await processor.process({ kind: 'app', submissionId: id.value });
  return sent[0];
}

describe('the marketplace (P8-WP5)', () => {
  let submissionId = '';

  it('takes a partner’s app for review, and shows it to nobody yet', async () => {
    const made = await maker('POST', '/apps', {
      name: 'Loyalty',
      permissions: ['products:read'],
      redirectUrls: [REDIRECT],
    });
    expect(made.status, made.text).toBe(201);
    app = {
      id: (made.body.app as { id: string }).id,
      secret: String(made.body.clientSecret),
    };
    const sent = await maker('POST', `/apps/${app.id}/listing`, LISTING);
    expect(sent.status, sent.text).toBe(201);
    submissionId = String(sent.body.id);

    expect(await found()).toEqual([]);
    expect((await store('GET', `/marketplace/apps/${app.id}`)).status).toBe(404);
    expect((await consent()).body.meta).toMatchObject({ reason: 'app_not_available' });
    // In the partner's own store it works already.
    expect((await consent('', partner)).status).toBe(200);
  });

  it('goes back with a note, by email to the partner, and is sent again', async () => {
    const back = await desk('POST', `/${submissionId}/actions/decide`, {
      outcome: 'returned',
      note: 'Say what it costs.\n\nAnd {who} runs it.',
    });
    expect(back.status, back.text).toBe(200);
    const email = await emailAbout(submissionId);
    expect(email).toMatchObject({
      to: 'hello@studio.example',
      subject: 'Loyalty needs changes',
    });
    expect(email?.text).toContain('And {who} runs it.');
    expect(email?.text).toContain(`/organizations/${partner.organizationId}/apps`);

    const again = await maker('POST', `/apps/${app.id}/listing`, LISTING);
    expect(again.status, again.text).toBe(201);
    submissionId = String(again.body.id);
    const listed = await maker('GET', '/app-submissions');
    expect((listed.body.data as { status: string }[]).map(({ status }) => status)).toEqual([
      'waiting',
      'returned',
    ]);
  });

  it('is listed once accepted, where a merchant finds it and installs it', async () => {
    await desk('POST', `/${submissionId}/actions/decide`, { outcome: 'accepted', note: 'Good.' });
    expect((await emailAbout(submissionId))?.subject).toBe('Loyalty is accepted');

    expect(await found('?query=POINTS&category=marketing')).toMatchObject([
      { name: 'Loyalty', developer: 'Studio North', isInstalled: false },
    ]);
    expect(await found('?query=100%25')).toEqual([]);
    expect(await found('?category=finance')).toEqual([]);

    const detail = await store('GET', `/marketplace/apps/${app.id}`);
    expect(detail.body).toMatchObject({ permissions: ['products:read'], isInstalled: false });
    const start = new URL(String(detail.body.installUrl));
    expect(start.origin + start.pathname).toBe('https://loyalty.example.com/install');
    expect(Object.fromEntries(start.searchParams)).toEqual({
      from: 'marketplace',
      store_id: merchant.storeId,
    });

    // The app's own site now sends the browser to the consent page.
    expect((await consent()).body).toMatchObject({ missing: [], app: { name: 'Loyalty' } });
    const agreed = await store('POST', '/app-authorizations', request());
    expect(agreed.status, agreed.text).toBe(201);
    const code = new URL(String(agreed.body.redirectUrl)).searchParams.get('code');
    const traded = await harness.call('POST', '/oauth/v1/token', {
      body: {
        grant_type: 'authorization_code',
        client_id: app.id,
        client_secret: app.secret,
        code,
        redirect_uri: REDIRECT,
        code_verifier: VERIFIER,
      },
    });
    expect(traded.body).toMatchObject({ scope: 'products:read' });
    expect(await found()).toMatchObject([{ isInstalled: true }]);
  });

  it('gives an app that grew no more than was reviewed', async () => {
    const wider = { permissions: ['products:read', 'customers:read'] };
    expect((await maker('PATCH', `/apps/${app.id}`, wider)).status).toBe(200);
    expect((await consent()).body).toMatchObject({ permissions: ['products:read'] });
    expect((await consent('customers:read')).status).toBe(422);
  });

  it('is gone from the marketplace once taken down; a store that has it keeps it', async () => {
    const down = await desk('POST', `/${submissionId}/actions/take-down`, {
      note: 'The page is gone.',
    });
    expect(down.status, down.text).toBe(200);
    expect(await found()).toEqual([]);
    expect((await emailAbout(submissionId))?.subject).toBe(
      'Loyalty is no longer in the marketplace',
    );
    const kept = await store('GET', '/app-installations');
    expect((kept.body.data as { appId: string }[]).map(({ appId }) => appId)).toContain(app.id);
  });

  it('has themes too, which a merchant adds and publishes', async () => {
    const catalog = await store('GET', '/themes/catalog');
    const themes = catalog.body.data as { id: string; slug: string; name: string }[];
    const atelier = themes.find(({ slug }) => slug === 'atelier');
    const added = await store('POST', '/themes', { themeId: atelier?.id });
    expect(added.status, added.text).toBe(201);
    const published = await store('POST', `/themes/${String(added.body.id)}/publish`);
    expect(published.status, published.text).toBe(200);
    expect(published.body).toMatchObject({ role: 'published' });
  });
});

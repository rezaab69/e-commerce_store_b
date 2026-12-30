import { createHmac } from 'node:crypto';

import { encodeTypeId, ID_PREFIXES } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  appsBed,
  CALLBACK,
  MANAGER,
  OWNER,
  STORE,
  userWith,
  VERIFIER,
} from '../test-support/apps-testbed.ts';

const EVERYTHING = userWith('orders:read', 'products:read');

async function start(changes: Parameters<ReturnType<typeof appsBed>['register']>[0] = {}) {
  const bed = appsBed();
  const { app, clientSecret } = await bed.register(changes);
  const tokens = await bed.grants.exchangeCode(app, {
    code: await bed.code(app),
    redirectUri: CALLBACK,
    verifier: VERIFIER,
  });
  const [installation] = bed.records.installations.values();
  if (!tokens.ok || installation === undefined) throw new Error('Not installed');
  return { ...bed, app, clientSecret, id: installation.id, tokens: tokens.value };
}

describe('AppInstallations (ADR-027)', () => {
  it('lists what is installed, and who may open its page', async () => {
    const { app, id, installations } = await start();

    expect(await installations.list(EVERYTHING)).toMatchObject([
      { app: { id: app.id }, installation: { id }, canOpen: true },
    ]);
    expect(await installations.list(userWith('products:read'))).toMatchObject([{ canOpen: false }]);
  });

  it('leaves out an app its maker deleted, whose tokens and page stop too', async () => {
    const { app, apps, grants, id, installations, tokens } = await start();
    await apps.delete(MANAGER, app.id);

    expect(await installations.list(EVERYTHING)).toEqual([]);
    expect(await installations.sessionToken(STORE, EVERYTHING, id)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect((await grants.client(app.id, tokens.refreshToken)).ok).toBe(false);
  });

  it('ends the tokens and the codes with the installation, and tells of it', async () => {
    const { app, code, events, grants, id, installations, records, tokens } = await start();
    const waiting = await code(app);

    expect(await installations.uninstall(id)).toEqual({ ok: true, value: { appId: app.id } });
    expect(events.map(({ type }) => type)).toEqual(['app.installed', 'app.uninstalled']);
    expect(records.tokens).toEqual([]);
    expect((await grants.refresh(app, tokens.refreshToken)).ok).toBe(false);
    const traded = await grants.exchangeCode(app, {
      code: waiting,
      redirectUri: CALLBACK,
      verifier: VERIFIER,
    });
    expect(traded.ok).toBe(false);
    expect((await installations.uninstall(id)).ok).toBe(false);
  });

  it('signs who is there for the page of the app, for a minute', async () => {
    const { app, clientSecret, clock, id, installations } = await start();
    const made = await installations.sessionToken(STORE, EVERYTHING, id);
    if (!made.ok) throw new Error('No token');
    const [header = '', claims = '', signature] = made.value.token.split('.');
    const now = clock.now().getTime() / 1_000;

    expect(signature).toBe(
      createHmac('sha256', clientSecret).update(`${header}.${claims}`).digest('base64url'),
    );
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({
      alg: 'HS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      iss: 'https://admin.example.com',
      aud: encodeTypeId(ID_PREFIXES.app, app.id),
      dest: encodeTypeId(ID_PREFIXES.store, STORE),
      sub: encodeTypeId(ID_PREFIXES.user, OWNER),
      iat: now,
      exp: now + 60,
    });
    expect(made.value.embedUrl).toBe('https://loyalty.example.com/admin');
  });

  it('opens no page for somebody who may do less than the app, or without a page', async () => {
    const { id, installations } = await start();
    const pageless = await start({ embedUrl: null });

    expect(await installations.sessionToken(STORE, userWith('orders:read'), id)).toMatchObject({
      ok: false,
      error: { code: 'forbidden' },
    });
    expect(await pageless.installations.sessionToken(STORE, EVERYTHING, pageless.id)).toMatchObject(
      { ok: false, error: { code: 'conflict' } },
    );
  });
});

describe('AppListeners (ADR-027)', () => {
  it('answers where an app listens now, and only for what it may read', async () => {
    const { app, apps, clientSecret, id, installations, listeners } = await start();

    expect((await listeners.of([id])).get(id)).toEqual({
      kind: 'custom',
      name: 'Loyalty',
      url: 'https://loyalty.example.com/events',
      topics: ['order.placed'],
    });
    expect(await listeners.secretsOf(id)).toEqual([clientSecret]);
    await apps.update(MANAGER, app.id, {
      events: { url: 'https://new.example.com/', topics: ['order.placed', 'product.updated'] },
    });
    expect((await listeners.of([id])).get(id)).toMatchObject({
      url: 'https://new.example.com/',
      topics: expect.arrayContaining(['order.placed', 'product.updated']) as unknown,
    });
    await installations.uninstall(id);
    expect((await listeners.of([id])).get(id)?.topics).toEqual([]);
  });

  it('forgets an app that was deleted, or that listens no more', async () => {
    const { app, apps, id, listeners } = await start();
    await apps.update(MANAGER, app.id, { events: null });
    expect((await listeners.of([id])).size).toBe(0);
    await apps.delete(MANAGER, app.id);
    expect(await listeners.secretsOf(id)).toEqual([]);
  });

  it('tells which installations have been over for a while', async () => {
    const { clock, id, installations, listeners } = await start();
    await installations.uninstall(id);
    clock.advance(1_000);

    expect(await listeners.over([id], clock.now())).toEqual(new Set([id]));
    expect(await listeners.over([id], new Date(clock.now().getTime() - 5_000))).toEqual(new Set());
  });
});

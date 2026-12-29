import type { Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import {
  appsBed,
  CALLBACK,
  ORGANIZATION,
  OTHER_STORE,
  STORE,
  userWith,
} from '../test-support/apps-testbed.ts';

const EVERYTHING = userWith('orders:read', 'products:read');

describe('AppConsents (ADR-027)', () => {
  it('shows what the app asks for and what this person cannot give', async () => {
    const { consents, register, request } = appsBed();
    const { app } = await register();

    expect(await consents.consent(STORE, userWith('products:read'), request(app))).toMatchObject({
      ok: true,
      value: {
        permissions: ['products:read', 'orders:read'],
        missing: ['orders:read'],
        developer: { name: 'Example Ltd' },
        installed: null,
        refusalUrl: `${CALLBACK}?error=access_denied&state=xyz`,
      },
    });
  });

  it('sends nobody to an address that is not the app’s, or for an app nobody made', async () => {
    const { consents, register, request } = appsBed();
    const { app } = await register();

    for (const wrong of [
      { redirectUri: 'https://evil.example.com/callback' },
      { redirectUri: `${CALLBACK}/more` },
      { redirectUri: `${CALLBACK}?more=1` },
      { appId: STORE },
    ]) {
      expect(await consents.consent(STORE, EVERYTHING, request(app, wrong))).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      });
    }
  });

  it('refuses a scope the app is not registered for', async () => {
    const { consents, register, request } = appsBed();
    const { app } = await register();

    for (const scope of ['customers:read', 'products:read nonsense', 'apps:manage']) {
      expect(await consents.consent(STORE, EVERYTHING, request(app, { scope }))).toMatchObject({
        ok: false,
        error: { code: 'validation_error' },
      });
    }
    expect(
      await consents.consent(STORE, EVERYTHING, request(app, { scope: 'products:read' })),
    ).toMatchObject({ ok: true, value: { permissions: ['products:read'], missing: [] } });
  });

  it('keeps a custom app in its store, and a partner’s in the stores of the partner', async () => {
    const { consents, partners, register, request } = appsBed();
    partners.add(ORGANIZATION);
    const { app: custom } = await register();
    const { app: partner } = await register({ storeId: null });
    const available = async (storeId: Uuid, app: typeof custom) =>
      (await consents.consent(storeId, EVERYTHING, request(app))).ok;

    expect(await available(STORE, custom)).toBe(true);
    expect(await available(OTHER_STORE, custom)).toBe(false);
    expect(await available(STORE, partner)).toBe(true);
    expect(await available(OTHER_STORE, partner)).toBe(false);
  });

  it('needs the plan for a custom app only', async () => {
    const { consents, partners, plan, register, request } = appsBed();
    partners.add(ORGANIZATION);
    plan.included = false;

    expect(
      await consents.consent(STORE, EVERYTHING, request((await register()).app)),
    ).toMatchObject({ ok: false, error: { code: 'plan_limit_exceeded' } });
    const { app } = await register({ storeId: null });
    expect(await consents.consent(STORE, EVERYTHING, request(app))).toMatchObject({ ok: true });
  });

  it('gives no code to somebody who may do less than the app', async () => {
    const { consents, records, register, request } = appsBed();
    const { app } = await register();

    expect(await consents.authorize(STORE, userWith('products:read'), request(app))).toMatchObject({
      ok: false,
      error: { code: 'forbidden', meta: { permission: 'orders:read' } },
    });
    expect(records.codes).toEqual([]);
  });

  it('sends the browser back with a code and the state, and keeps only its hash', async () => {
    const { consents, events, records, register, request } = appsBed();
    const { app } = await register({ redirectUrls: [`${CALLBACK}?tenant=7`] });

    const authorized = await consents.authorize(
      STORE,
      EVERYTHING,
      request(app, { redirectUri: `${CALLBACK}?tenant=7`, state: 'a b&c' }),
    );
    const url = new URL(authorized.ok ? authorized.value.redirectUrl : 'about:blank');

    expect(url.searchParams.get('tenant')).toBe('7');
    expect(url.searchParams.get('state')).toBe('a b&c');
    expect(url.searchParams.get('code')).toMatch(/^sbc_0193a9c41a2b7c3d8e4f5a6b7c8d9e0f_/);
    expect(records.codes).toHaveLength(1);
    expect(records.codes[0]?.codeHash).toBe(`hash of ${url.searchParams.get('code') ?? ''}`);
    // It is not installed before it trades the code.
    expect([records.installations.size, events.length]).toEqual([0, 0]);
  });
});

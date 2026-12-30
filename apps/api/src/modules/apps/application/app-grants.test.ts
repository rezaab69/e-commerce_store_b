import { APP_CODE_SECONDS, APP_REFRESH_GRACE_SECONDS, APP_REFRESH_TOKEN_DAYS } from '@sb/contracts';
import { describe, expect, it } from 'vitest';

import {
  appsBed,
  CALLBACK,
  challengeOf,
  MANAGER,
  STORE,
  userWith,
  VERIFIER,
} from '../test-support/apps-testbed.ts';

const INVALID = { ok: false, error: { error: 'invalid_grant' } };

async function start() {
  const bed = appsBed();
  const { app, clientSecret } = await bed.register();
  const trade = (code: string, changes: { redirectUri?: string; verifier?: string } = {}) =>
    bed.grants.exchangeCode(app, { code, redirectUri: CALLBACK, verifier: VERIFIER, ...changes });
  const installed = async () => {
    const tokens = await trade(await bed.code(app));
    if (!tokens.ok) throw new Error(tokens.error.description);
    return tokens.value;
  };
  const works = async (accessToken: string) =>
    (await bed.deps.tokens().working(bed.deps.secrets.hash(accessToken), bed.clock.now())) !== null;
  return { ...bed, app, clientSecret, trade, installed, works };
}

describe('AppGrants (ADR-027)', () => {
  it('knows a client by its secret alone', async () => {
    const { app, clientSecret, grants } = await start();

    expect(await grants.client(app.id, clientSecret)).toEqual({ ok: true, value: app });
    for (const refused of [
      await grants.client(app.id, `${clientSecret}x`),
      await grants.client(app.id, ''),
      await grants.client(STORE, clientSecret),
      await grants.client(null, clientSecret),
    ]) {
      expect(refused).toMatchObject({ ok: false, error: { error: 'invalid_client' } });
    }
  });

  it('installs the app with what was agreed to when it trades the code', async () => {
    const { events, installed, records, works } = await start();
    const tokens = await installed();

    expect(tokens).toMatchObject({ storeId: STORE, permissions: ['products:read', 'orders:read'] });
    expect(await works(tokens.accessToken)).toBe(true);
    expect([...records.installations.values()]).toHaveLength(1);
    expect(events.map(({ type }) => type)).toEqual(['app.installed']);
  });

  it('refuses a code for another verifier, address or app, or too late, and spends it', async () => {
    const { clock, code, app, grants, records, register, trade } = await start();
    const { app: other } = await register();

    expect(await trade(await code(app), { verifier: 'w'.repeat(43) })).toMatchObject(INVALID);
    expect(await trade(await code(app), { verifier: 'short' })).toMatchObject(INVALID);
    expect(await trade(await code(app), { redirectUri: `${CALLBACK}/x` })).toMatchObject(INVALID);
    const wrong = await code(app);
    expect(
      await grants.exchangeCode(other, {
        code: wrong,
        redirectUri: CALLBACK,
        verifier: VERIFIER,
      }),
    ).toMatchObject(INVALID);
    const late = await code(app);
    clock.advance(APP_CODE_SECONDS * 1_000);
    expect(await trade(late)).toMatchObject(INVALID);
    expect(await trade('sbc_made-up')).toMatchObject(INVALID);
    expect(records.installations.size).toBe(0);
  });

  it('does not take the challenge itself for the verifier', async () => {
    const { app, code, trade } = await start();

    expect(await trade(await code(app), { verifier: challengeOf(VERIFIER) })).toMatchObject(
      INVALID,
    );
  });

  it('ends what a code gave when the code comes again', async () => {
    const { app, code, trade, works } = await start();
    const once = await code(app);
    const tokens = await trade(once);
    if (!tokens.ok) throw new Error('Not traded');

    expect(await trade(once)).toMatchObject(INVALID);
    expect(await works(tokens.value.accessToken)).toBe(false);
  });

  it('replaces what the app may do, and its tokens, when somebody agrees again', async () => {
    const { app, code, installed, records, trade, works } = await start();
    const before = await installed();
    const after = await trade(
      await code(app, userWith('products:read'), { scope: 'products:read' }),
    );

    expect(after).toMatchObject({ ok: true, value: { permissions: ['products:read'] } });
    expect(await works(before.accessToken)).toBe(false);
    expect([...records.installations.values()]).toMatchObject([{ permissions: ['products:read'] }]);
  });

  it('gives new tokens for a refresh token, whose last answer may have been lost', async () => {
    const { app, clock, grants, installed, works } = await start();
    const first = await installed();
    const second = await grants.refresh(app, first.refreshToken);
    clock.advance(APP_REFRESH_GRACE_SECONDS * 1_000);
    const again = await grants.refresh(app, first.refreshToken);

    expect(second).toMatchObject({ ok: true });
    expect(again).toMatchObject({ ok: true });
    expect(await works(again.ok ? again.value.accessToken : '')).toBe(true);
  });

  it('ends every token when an old refresh token is used later', async () => {
    const { app, clock, grants, installed, records } = await start();
    const first = await installed();
    const second = await grants.refresh(app, first.refreshToken);
    clock.advance(APP_REFRESH_GRACE_SECONDS * 1_000 + 1);

    expect(await grants.refresh(app, first.refreshToken)).toMatchObject(INVALID);
    expect(records.tokens).toEqual([]);
    expect(await grants.refresh(app, second.ok ? second.value.refreshToken : '')).toMatchObject(
      INVALID,
    );
  });

  it('counts the life of a refresh token from its last use', async () => {
    const { app, clock, grants, installed } = await start();
    const day = 24 * 3_600_000;
    let { refreshToken } = await installed();
    for (let use = 0; use < 3; use += 1) {
      clock.advance((APP_REFRESH_TOKEN_DAYS - 1) * day);
      const next = await grants.refresh(app, refreshToken);
      if (!next.ok) throw new Error('It was over');
      ({ refreshToken } = next.value);
    }
    clock.advance(APP_REFRESH_TOKEN_DAYS * day);
    expect(await grants.refresh(app, refreshToken)).toMatchObject(INVALID);
  });

  it('gives less once the app is registered for less, and never more than was agreed to', async () => {
    const { app, apps, grants, installed } = await start();
    const { refreshToken } = await installed();
    const changed = await apps.update(MANAGER, app.id, {
      permissions: ['customers:read', 'products:read'],
    });
    if (!changed.ok) throw new Error('Not changed');

    expect(await grants.refresh(changed.value, refreshToken)).toMatchObject({
      ok: true,
      value: { permissions: ['products:read'] },
    });
  });

  it('revokes with the app’s own refresh token only', async () => {
    const { app, grants, installed, records, register } = await start();
    const { app: other } = await register();
    const { refreshToken } = await installed();

    await grants.revoke(other, refreshToken);
    await grants.revoke(app, 'sbr_unknown');
    expect(records.tokens).toHaveLength(2);
    expect(await grants.refresh(other, refreshToken)).toMatchObject(INVALID);
    await grants.revoke(app, refreshToken);
    expect(records.tokens).toEqual([]);
  });
});

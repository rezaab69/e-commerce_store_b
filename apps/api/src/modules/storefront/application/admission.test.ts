// Who may read which store (API design §4; security §5.3): each credential, what it reaches, and
// everything that is refused.
import {
  parseKeyRing,
  SERVICE_TOKEN,
  type ServiceClaims,
  signToken,
} from '@sb/contracts/signed-token';
import { encodeTypeId, ID_PREFIXES, manualClock, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { StoreProfile } from '../../../runtime/tenant/storefront-context.ts';
import { type Credentials, StorefrontAdmission } from './admission.ts';
import type { PublishableKeyRecord } from './ports.ts';
import { PREVIEW_TOKEN } from '../../themes/index.ts';

const now = '2026-12-14T12:00:00.000Z';
const storeA = '0193c0a0-0000-7000-8000-00000000000a' as Uuid;
const storeB = '0193c0a0-0000-7000-8000-00000000000b' as Uuid;
const theme = '0193c0a0-0000-7000-8000-0000000000e1' as Uuid;
const staff = '0193c0a0-0000-7000-8000-0000000000f1' as Uuid;
const serviceKeys = parseKeyRing(`s1:${'11'.repeat(32)}`);
/** The token of a preview link of store A. */
const LINK = 'l'.repeat(43);
const previewKeys = parseKeyRing(`p1:${'22'.repeat(32)}`);
const KEY_A = `pk_${'a'.repeat(32)}`;
const KEY_B = `pk_${'b'.repeat(32)}`;

const profile = (id: Uuid, status: StoreProfile['status']): StoreProfile => ({
  id,
  handle: 'lamps',
  name: 'Lamps',
  status,
  countryCode: 'DE',
  currencyCode: 'EUR',
  defaultLocale: 'de',
  timezone: 'Europe/Berlin',
  primaryDomain: 'lamps.stores.localhost',
});

const keyRecord = (
  key: string,
  storeId: Uuid,
  allowedOrigins: readonly string[] = [],
): PublishableKeyRecord => ({
  id: staff,
  storeId,
  name: 'Web',
  key,
  allowedOrigins,
  createdAt: new Date(now),
});

function setup(status: StoreProfile['status'] = 'active') {
  const clock = manualClock(now);
  const keys = new Map([
    [KEY_A, keyRecord(KEY_A, storeA)],
    [KEY_B, keyRecord(KEY_B, storeB, ['https://shop.example.com'])],
  ]);
  const looked: string[] = [];
  const admission = new StorefrontAdmission({
    clock,
    serviceKeys,
    previewKeys,
    sharedPreview: (id, token) => Promise.resolve(id === storeA && token === LINK ? theme : null),
    stores: {
      storeAt: (hostname) => Promise.resolve(hostname === 'lamps.stores.localhost' ? storeA : null),
      profile: (id) => Promise.resolve(id === storeA || id === storeB ? profile(id, status) : null),
    },
    keys: {
      known: (key) => keys.get(key),
      find: (key) => {
        looked.push(key);
        return Promise.resolve(keys.get(key) ?? null);
      },
    },
  });
  const admit = (credentials: Partial<Credentials>, anyStatus = false) =>
    admission.admit(
      {
        serviceToken: undefined,
        publishableKey: undefined,
        previewToken: undefined,
        origin: undefined,
        ...credentials,
      },
      { anyStatus },
    );
  return { admission, admit, clock, looked };
}

const service = (claims: ServiceClaims, at = now) =>
  signToken(SERVICE_TOKEN, serviceKeys, claims, new Date(at));

const preview = (storeId: Uuid, at = now) =>
  signToken(
    PREVIEW_TOKEN,
    previewKeys,
    {
      storeId: encodeTypeId(ID_PREFIXES.store, storeId),
      themeId: encodeTypeId(ID_PREFIXES.themeInstance, theme),
      userId: encodeTypeId(ID_PREFIXES.user, staff),
    },
    new Date(at),
  );

describe('a service token', () => {
  it('reaches the store of its host, port and case aside, or the store it names', async () => {
    const { admit } = setup();
    const byHost = await admit({ serviceToken: service({ host: 'Lamps.stores.localhost:3000' }) });
    const byId = await admit({
      serviceToken: service({ storeId: encodeTypeId(ID_PREFIXES.store, storeB) }),
    });

    expect(byHost).toMatchObject({
      ok: true,
      value: {
        context: { storeId: storeA, actor: { kind: 'storefront', client: 'first_party' } },
        previewThemeId: null,
        ownOrigins: [],
      },
    });
    expect(byId).toMatchObject({ ok: true, value: { context: { storeId: storeB } } });
  });

  it.each([
    [{ host: 'unknown.example.com' }],
    [{ host: 'not a host' }],
    [{ storeId: 'store_00000000000000000000000000' }],
    [{ storeId: 'nonsense' }],
  ])('for %o finds no store', async (claims) => {
    const { admit } = setup();

    expect(await admit({ serviceToken: service(claims) })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('is refused when expired, forged or signed for a preview', async () => {
    const { admit, admission, clock } = setup();
    const valid = service({ host: 'lamps.stores.localhost' });
    const credentials = (serviceToken: string): Credentials => ({
      serviceToken,
      publishableKey: undefined,
      previewToken: undefined,
      origin: undefined,
    });
    expect(admission.identify(credentials(valid))).toEqual({
      kind: 'first_party',
      store: 'lamps.stores.localhost',
    });

    for (const token of ['', 'nonsense', `${valid}x`, preview(storeA)]) {
      expect(await admit({ serviceToken: token }), token).toMatchObject({
        error: { code: 'unauthenticated' },
      });
      expect(admission.identify(credentials(token))).toBeNull();
    }
    clock.advance(300_000);
    expect(await admit({ serviceToken: valid })).toMatchObject({
      error: { code: 'unauthenticated' },
    });
  });
});

describe('a publishable key', () => {
  it('reaches its store, as a headless client', async () => {
    const { admit, admission } = setup();

    expect(await admit({ publishableKey: KEY_A })).toMatchObject({
      ok: true,
      value: { context: { storeId: storeA, actor: { kind: 'storefront', client: 'headless' } } },
    });
    expect(
      admission.identify({
        serviceToken: undefined,
        publishableKey: KEY_A,
        previewToken: undefined,
        origin: undefined,
      }),
    ).toEqual({ kind: 'headless', storeId: storeA });
  });

  it('is refused when unknown, and not even looked up when it cannot be one', async () => {
    const { admit, admission, looked } = setup();
    const unknown = `pk_${'z'.repeat(32)}`;

    for (const publishableKey of [unknown, 'pk_short', '', `${KEY_A}, ${KEY_B}`]) {
      expect(await admit({ publishableKey })).toMatchObject({ error: { code: 'unauthenticated' } });
    }
    expect(looked).toEqual([unknown]);
    expect(
      admission.identify({
        serviceToken: undefined,
        publishableKey: unknown,
        previewToken: undefined,
        origin: undefined,
      }),
    ).toBeNull();
  });

  it('works from the origins it allows, and from servers', async () => {
    const { admit } = setup();
    const from = (origin?: string) => admit({ publishableKey: KEY_B, origin });

    expect((await from('https://shop.example.com')).ok).toBe(true);
    expect((await from()).ok).toBe(true);
    for (const origin of ['https://evil.example', 'http://shop.example.com', 'null']) {
      expect(await from(origin), origin).toMatchObject({ error: { code: 'forbidden' } });
    }
    expect((await admit({ publishableKey: KEY_A, origin: 'https://any.example' })).ok).toBe(true);
  });
});

describe('every request', () => {
  it('needs exactly one credential', async () => {
    const { admit } = setup();
    const both = {
      serviceToken: service({ host: 'lamps.stores.localhost' }),
      publishableKey: KEY_A,
    };

    expect(await admit({})).toMatchObject({ error: { code: 'unauthenticated' } });
    expect(await admit({ previewToken: preview(storeA) })).toMatchObject({
      error: { code: 'unauthenticated' },
    });
    expect(await admit(both)).toMatchObject({ error: { code: 'unauthenticated' } });
  });

  it.each(['trial', 'active', 'past_due'] as const)('is served by a %s store', async (status) => {
    expect((await setup(status).admit({ publishableKey: KEY_A })).ok).toBe(true);
  });

  it.each(['suspended', 'closed'] as const)(
    'is refused by a %s store, except for its profile',
    async (status) => {
      const { admit } = setup(status);

      expect(await admit({ publishableKey: KEY_A })).toMatchObject({
        error: { code: 'forbidden', meta: { storeStatus: status } },
      });
      expect((await admit({ publishableKey: KEY_A }, true)).ok).toBe(true);
    },
  );

  it('sees the draft that a shared link opens, in that link’s store only', async () => {
    const { admit } = setup();
    expect(await admit({ publishableKey: KEY_A, previewToken: LINK })).toMatchObject({
      value: { previewThemeId: theme },
    });
    const inOther = service({ storeId: encodeTypeId(ID_PREFIXES.store, storeB) });
    expect(await admit({ serviceToken: inOther, previewToken: LINK })).toMatchObject({
      error: { code: 'unauthenticated' },
    });
  });

  it('sees the draft its preview token names, in that token’s store only', async () => {
    const { admit, clock } = setup();

    expect(await admit({ publishableKey: KEY_A, previewToken: preview(storeA) })).toMatchObject({
      value: { previewThemeId: theme },
    });
    for (const previewToken of [preview(storeB), 'nonsense', '', service({ host: 'a.b' })]) {
      expect(await admit({ publishableKey: KEY_A, previewToken })).toMatchObject({
        error: { code: 'unauthenticated' },
      });
    }
    const token = preview(storeA);
    clock.advance(3_600_000);
    expect(await admit({ publishableKey: KEY_A, previewToken: token })).toMatchObject({
      error: { code: 'unauthenticated' },
    });
  });
});

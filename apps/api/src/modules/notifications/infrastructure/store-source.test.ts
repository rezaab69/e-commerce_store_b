import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import { STORE } from '../test-support/testbed.ts';
import { storeSource } from './store-source.ts';

const LOGO = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;

type Sources = Parameters<typeof storeSource>[0];

function source({
  hostname = 'lamps.example.com',
  accent = '#0a7d4f',
  width = 1_000,
  height = 250,
  sizes = [160, 480, 960],
  storefrontUrl = 'https://{domain}',
  branding = {},
}: {
  readonly hostname?: string | null;
  readonly accent?: string;
  readonly width?: number | null;
  readonly height?: number;
  readonly sizes?: readonly number[];
  readonly storefrontUrl?: string;
  readonly branding?: { readonly logoId?: Uuid; readonly color?: string; readonly footer?: string };
} = {}) {
  const profile = {
    name: 'Lamps',
    defaultLocale: 'de',
    timezone: 'Europe/Berlin',
    currencyCode: 'EUR',
  };
  const view = {
    width,
    height,
    image: {
      sizes: sizes.map((size) => ({ width: size, url: `https://img.example/${String(size)}` })),
    },
  };
  // Verified boundary: only what the source reads of each module is here.
  return storeSource({
    stores: { publicStore: () => Promise.resolve(profile) },
    domains: { primaryHostname: () => Promise.resolve(hostname) },
    themes: {
      published: () =>
        Promise.resolve({
          settings: { colorAccent: accent },
          manifest: { settings: {} },
        }),
      template: () =>
        Promise.resolve({
          document: {
            schemaVersion: 1,
            sections: {
              top: {
                type: 'header',
                settings: { logo: { mediaId: encodeTypeId(ID_PREFIXES.media, LOGO) } },
              },
            },
            order: ['top'],
          },
        }),
    },
    media: { views: () => Promise.resolve(new Map([[LOGO, view]])) },
    sender: {
      current: () =>
        Promise.resolve({
          senderName: 'The lamps',
          contactEmail: 'hello@example.com',
          logoId: null,
          color: '',
          footer: '',
          ...branding,
        }),
    },
    staff: {
      withPermission: (_store: Uuid, permission: string) =>
        Promise.resolve([{ email: permission }]),
    },
    storefrontUrl,
  } as unknown as Sources);
}

describe('what the store is, for its emails (P4.10.1)', () => {
  it('is its name, address, color and a logo sharp enough for every screen', async () => {
    expect(await source().look(STORE)).toEqual({
      storeName: 'Lamps',
      url: 'https://lamps.example.com',
      locale: 'de',
      timeZone: 'Europe/Berlin',
      currencyCode: 'EUR',
      logo: { url: 'https://img.example/480', width: 200, height: 50 },
      footer: '',
      color: '#0a7d4f',
      textColor: '#ffffff',
    });
  });

  it('is what the merchant chose for emails, before the theme (P6.6.2)', async () => {
    const own = source({ branding: { color: '#ffe08a', footer: 'Lamps Ltd' } });
    expect(await own.look(STORE)).toMatchObject({
      color: '#ffe08a',
      // Readable on it, whatever the theme has.
      textColor: '#000000',
      footer: 'Lamps Ltd',
    });
    // A logo that is gone gives way to the theme's.
    const gone = '0193a9c4-1a2b-7c3d-8e4f-0000000000f9' as Uuid;
    expect((await source({ branding: { logoId: gone } }).look(STORE))?.logo).not.toBeNull();
  });

  it('keeps a tall logo low, and never enlarges a small one', async () => {
    const tall = await source({ width: 400, height: 800 }).look(STORE);
    expect(tall?.logo).toMatchObject({ width: 40, height: 80 });
    const small = await source({ width: 60, height: 30, sizes: [60] }).look(STORE);
    expect(small?.logo).toEqual({ url: 'https://img.example/60', width: 60, height: 30 });
  });

  it('goes without a logo that is not ready, and with a color of its own', async () => {
    expect((await source({ width: null }).look(STORE))?.logo).toBeNull();
    expect((await source({ sizes: [] }).look(STORE))?.logo).toBeNull();
    expect(await source({ accent: '' }).look(STORE)).toMatchObject({
      color: '#1f4ed8',
      textColor: '#ffffff',
    });
  });

  it('is at the address the platform serves stores at, or nothing without one', async () => {
    const local = source({ storefrontUrl: 'http://{domain}:3000' });
    expect((await local.look(STORE))?.url).toBe('http://lamps.example.com:3000');
    expect(await source({ hostname: null }).look(STORE)).toBeNull();
  });

  it('names its sender, and the staff who may see orders', async () => {
    expect(await source().sender()).toEqual({
      senderName: 'The lamps',
      contactEmail: 'hello@example.com',
    });
    expect(await source().staff(STORE)).toEqual([{ email: 'orders:read' }]);
  });
});

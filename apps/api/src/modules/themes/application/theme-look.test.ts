import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { describe, expect, it } from 'vitest';

import type { ShownTheme } from './shown-themes.ts';
import { themeLook } from './theme-look.ts';

const LOGO = '0193a9c4-1a2b-7c3d-8e4f-0000000000a1' as Uuid;
/** As image settings are stored (storefront §4). */
const logo = { mediaId: encodeTypeId(ID_PREFIXES.media, LOGO), alt: 'Lamp Works' };

function look(
  settings: Record<string, unknown>,
  header: unknown,
  defaults: Record<string, unknown> = {},
) {
  const theme = { settings, manifest: { settings: defaults } } as unknown as ShownTheme;
  return themeLook({
    published: () => Promise.resolve(theme),
    template: () =>
      Promise.resolve(header === null ? null : ({ document: header } as unknown as never)),
  });
}

const header = (...sections: object[]) => ({
  schemaVersion: 1,
  sections: Object.fromEntries(
    sections.map((section, index) => [`s${String(index)}`, { type: 'header', ...section }]),
  ),
  order: sections.map((_section, index) => `s${String(index)}`),
});

describe('what an email takes from the theme (NTF-001)', () => {
  it('is the store’s accent color and the logo of its header', async () => {
    expect(
      await look(
        { colorAccent: '#0a7d4f', colorAccentText: '#ffffff' },
        header({ settings: {} }, { settings: { logo } }),
      ),
    ).toEqual({ accent: '#0a7d4f', accentText: '#ffffff', logoId: LOGO });
  });

  it('falls back to the theme’s own color, and refuses what is no color', async () => {
    const defaults = { colorAccent: { type: 'color', default: '#112233' }, colorAccentText: {} };

    expect(await look({}, null, defaults)).toEqual({
      accent: '#112233',
      accentText: null,
      logoId: null,
    });
    expect(await look({ colorAccent: 'red;background:url(x)' }, null)).toMatchObject({
      accent: null,
    });
  });

  it('has no logo from a section that is not shown, or from what is no image', async () => {
    const { logoId } = await look(
      {},
      header({ disabled: true, settings: { logo } }, { settings: { logo: 'nothing' } }),
    );

    expect(logoId).toBeNull();
  });

  it('has the global logo when the header has none of its own (P5.5.1)', async () => {
    const other = '0193a9c4-1a2b-7c3d-8e4f-0000000000a2' as Uuid;
    const own = { mediaId: encodeTypeId(ID_PREFIXES.media, other) };

    expect(await look({ logo }, null)).toMatchObject({ logoId: LOGO });
    expect(await look({ logo }, header({ settings: { logo: own } }))).toMatchObject({
      logoId: other,
    });
  });

  it('is nothing before the store has a theme', async () => {
    const none = { published: () => Promise.resolve(null), template: () => Promise.resolve(null) };

    expect(await themeLook(none)).toEqual({ accent: null, accentText: null, logoId: null });
  });
});

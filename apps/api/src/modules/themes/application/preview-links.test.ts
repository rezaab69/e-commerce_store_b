import { PREVIEW_LINKS_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { createThemesTestbed, type ThemesTestbed } from '../test-support/testbed.ts';

const DAY = 86_400_000;

let bed: ThemesTestbed;
let theme: Uuid;

beforeEach(async () => {
  bed = createThemesTestbed();
  await bed.useCases.provisionDefault();
  const [first] = await bed.useCases.list(null, 1);
  if (first === undefined) throw new Error('No theme');
  theme = first.instance.id;
});

async function made(days = 7) {
  const link = await bed.links.create(theme, { days, userId: bed.storeId });
  if (!link.ok) throw new Error(link.error.message);
  return link.value;
}

describe('a preview link (P5.4.5)', () => {
  it('opens its theme until it expires, and its token is stored as a hash', async () => {
    const { link, token } = await made(2);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(JSON.stringify(bed.storedLinks.stored)).not.toContain(token);
    expect(await bed.links.themeOf(token)).toBe(theme);
    expect(await bed.links.list(theme)).toMatchObject({ value: [{ id: link.id }] });

    bed.clock.advance(2 * DAY - 1);
    expect(await bed.links.themeOf(token)).toBe(theme);
    bed.clock.advance(1);
    expect(await bed.links.themeOf(token)).toBeNull();
    expect(await bed.links.list(theme)).toEqual({ ok: true, value: [] });
  });

  it('opens nothing once revoked, and is revoked once', async () => {
    const { link, token } = await made();
    const other = await made();
    expect(await bed.links.revoke(theme, link.id)).toMatchObject({ ok: true });
    expect(await bed.links.themeOf(token)).toBeNull();
    expect(await bed.links.themeOf(other.token)).toBe(theme);
    expect(await bed.links.revoke(theme, link.id)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(await bed.links.revoke(bed.storeId, other.link.id)).toMatchObject({ ok: false });
  });

  it.each(['', 'short', 'v1.k.payload.mac', 'x'.repeat(44), `${'x'.repeat(42)}.`])(
    'does not look for %j',
    async (token) => {
      expect(await bed.links.themeOf(token)).toBeNull();
    },
  );

  it('is one of so many, of which those that ended do not count', async () => {
    const first = await made(1);
    for (let count = 1; count < PREVIEW_LINKS_MAX; count += 1) await made(7);
    expect(await bed.links.create(theme, { days: 7, userId: null })).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'too_many_links' } },
    });
    bed.clock.advance(DAY);
    await made();
    expect(bed.storedLinks.stored).toHaveLength(PREVIEW_LINKS_MAX);
    expect(bed.storedLinks.stored.some(({ id }) => id === first.link.id)).toBe(false);
  });

  it('is of a theme of the library, never of a working copy', async () => {
    await bed.useCases.replaceSettings(theme, 1, { colorAccent: '#00ff00' });
    const copy = await bed.themes.workingCopyOf(theme);
    for (const id of [copy?.id ?? theme, bed.storeId]) {
      expect(await bed.links.create(id, { days: 7, userId: null })).toMatchObject({
        error: { code: 'not_found' },
      });
      expect(await bed.links.list(id)).toMatchObject({ error: { code: 'not_found' } });
    }
  });
});

// What the Storefront API shows of a theme (P3.3.3, P3.3.6): the published state to shoppers, and
// the working copy only to who names the instance.
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { createThemesTestbed, type ThemesTestbed } from '../test-support/testbed.ts';

let bed: ThemesTestbed;

beforeEach(() => {
  bed = createThemesTestbed();
});

async function provisioned(): Promise<Uuid> {
  await bed.useCases.provisionDefault();
  const theme = await bed.shown.published();
  if (theme === null) throw new Error('No theme');
  return theme.id;
}

async function changeSettings(id: Uuid, settings: { colorAccent: string }): Promise<void> {
  const current = await bed.useCases.settings(id);
  if (!current.ok) throw new Error('No settings');
  const changed = await bed.useCases.replaceSettings(id, current.value.version, settings);
  expect(changed).toMatchObject({ ok: true, value: { kind: 'done' } });
}

describe('the shown theme', () => {
  it('is nothing before the store has one', async () => {
    expect(await bed.shown.published()).toBeNull();
  });

  it('is the published one, without its unpublished changes', async () => {
    const id = await provisioned();
    await changeSettings(id, { colorAccent: '#123456' });

    const published = await bed.shown.published();
    const draft = await bed.shown.draft(id);

    expect(published).toMatchObject({ id, slug: 'base', major: 1, settings: {}, source: id });
    expect(draft).toMatchObject({ id, settings: { colorAccent: '#123456' } });
    expect(draft?.source).not.toBe(id);
  });

  it('takes the templates from the same state as the settings', async () => {
    const id = await provisioned();
    const index = await bed.useCases.template(id, 'index');
    if (!index.ok) throw new Error('No template');
    await bed.useCases.replaceTemplate(id, 'index', index.value.version, {
      schemaVersion: 1,
      sections: { draft: { type: 'rich-text', settings: {} } },
      order: ['draft'],
    });
    const [published, draft] = [await bed.shown.published(), await bed.shown.draft(id)];
    if (published === null || draft === null) throw new Error('No theme');

    expect((await bed.shown.template(published, 'index'))?.document).not.toMatchObject({
      order: ['draft'],
    });
    expect((await bed.shown.template(draft, 'index'))?.document).toMatchObject({
      order: ['draft'],
    });
    expect(await bed.shown.templateKeys(published)).toContain('index');
    expect(await bed.shown.template(published, 'product.gift')).toBeNull();
  });

  it('is a draft as it stands, when it has no working copy', async () => {
    const id = await provisioned();
    const installed = await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId });
    if (!installed.ok) throw new Error('Not installed');
    const draft = installed.value.instance.id;

    expect(await bed.shown.draft(draft)).toMatchObject({ id: draft, source: draft });
    expect((await bed.shown.published())?.id).toBe(id);
  });

  it('is never found by a working copy’s own identifier, nor by an unknown one', async () => {
    const id = await provisioned();
    await changeSettings(id, { colorAccent: '#123456' });
    const copy = (await bed.shown.draft(id))?.source;
    if (copy === undefined) throw new Error('No working copy');

    expect(await bed.shown.draft(copy)).toBeNull();
    expect(await bed.shown.draft(bed.storeId)).toBeNull();
  });
});

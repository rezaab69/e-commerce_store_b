// A store's theme becomes the next major version of it, with what the merchant made of it (THM-015).
import type { Uuid } from '@sb/core';
import { BASE_THEME } from '@sb/theme-base/package';
import type { ThemeInstanceData, ThemePackage } from '@sb/theme-sdk/document';
import { describe, expect, it } from 'vitest';

import { createThemesTestbed, type ThemesTestbed } from '../test-support/testbed.ts';
import type { ThemeActor } from './ports.ts';

const NOBODY = '0193b6d4-0000-7000-8000-00000000ffff' as Uuid;

const { colorAccent, ...otherSettings } = BASE_THEME.manifest.settings;
if (colorAccent === undefined) throw new Error('The base theme has an accent color');

const renamed = ({ settings, templates }: ThemeInstanceData): ThemeInstanceData => {
  const { colorAccent: color, ...rest } = settings;
  return { settings: color === undefined ? rest : { ...rest, colorBrand: color }, templates };
};

/** The base theme's next major, in which the accent color has another name. */
const next = (migrate: (instance: ThemeInstanceData) => ThemeInstanceData): ThemePackage => ({
  ...BASE_THEME,
  manifest: {
    ...BASE_THEME.manifest,
    version: '2.0.0',
    major: 2,
    settings: { ...otherSettings, colorBrand: colorAccent },
    stylePresets: [],
    migrations: [2],
  },
  migrations: { 2: migrate },
});

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

const text = (html: string) => ({
  schemaVersion: 1,
  sections: { intro: { type: 'rich-text', settings: { body: html } } },
  order: ['intro'],
});

/** A store on the first major, as it was before the platform shipped the second. */
async function storeOf(
  migrate: (instance: ThemeInstanceData) => ThemeInstanceData = renamed,
): Promise<{ bed: ThemesTestbed; id: Uuid; staff: ThemeActor }> {
  const bed = createThemesTestbed([BASE_THEME, next(migrate)]);
  const installed = await bed.useCases.install(bed.storeId, {
    themeId: bed.baseThemeId,
    major: 1,
    name: 'Mine',
  });
  const { id } = value(installed).instance;
  const staff: ThemeActor = { type: 'user', id: bed.storeId };
  value(await bed.useCases.publish(id, staff));
  return { bed, id, staff };
}

describe('updating a theme to its next major version (THM-015; storefront §13)', () => {
  it('is offered to an older instance, and to no newest one', async () => {
    const { bed, id } = await storeOf();
    expect(value(await bed.useCases.get(id)).update).toMatchObject({ major: 2, version: '2.0.0' });
    const fresh = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    expect(fresh).toMatchObject({ update: null, instance: { major: 2 } });
    expect(await bed.useCases.prepareUpdate(bed.storeId, fresh.instance.id, 'Next')).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'no_theme_update' } },
    });
  });

  it('makes a draft with the merchant’s changes, unpublished ones too, and publishes it', async () => {
    const { bed, id, staff } = await storeOf();
    const { version } = value(await bed.useCases.settings(id));
    value(await bed.useCases.replaceSettings(id, version, { colorAccent: '#00ff00' }));
    value(await bed.useCases.createTemplate(id, { type: 'page', name: 'wide' }));
    const before = value(await bed.useCases.templates(id)).map(({ key }) => key);

    const { instance } = value(await bed.useCases.prepareUpdate(bed.storeId, id, 'Mine 2'));

    expect(instance).toMatchObject({
      name: 'Mine 2',
      role: 'draft',
      major: 2,
      settings: { colorBrand: '#00ff00' },
    });
    const after = value(await bed.useCases.templates(instance.id)).map(({ key }) => key);
    expect(after.toSorted()).toEqual(before.toSorted());
    expect(after).toContain('page.wide');
    // The store's own theme is as it was, with its changes still unpublished.
    expect(value(await bed.useCases.get(id)).instance).toMatchObject({
      role: 'published',
      major: 1,
      hasWorkingCopy: true,
    });
    expect(value(await bed.useCases.settings(id)).settings).toEqual({ colorAccent: '#00ff00' });

    value(await bed.useCases.publish(instance.id, staff));
    expect(await bed.shown.published()).toMatchObject({ major: 2 });
  });

  it('cleans what the migration returns, and fills in templates it left out', async () => {
    const { bed, id } = await storeOf(({ settings }) => ({
      settings,
      templates: { index: text('<p>Hi</p><script>steal()</script>') },
    }));
    const { instance } = value(await bed.useCases.prepareUpdate(bed.storeId, id, 'Mine 2'));

    const index = value(await bed.useCases.template(instance.id, 'index'));
    expect(JSON.stringify(index.document)).not.toContain('script');
    expect(value(await bed.useCases.template(instance.id, 'product')).document).toEqual(
      BASE_THEME.templates.product,
    );
  });

  it.each([
    [
      'throws',
      () => {
        throw new Error('A mistake');
      },
    ],
    [
      'leaves what the new version does not know',
      (instance: ThemeInstanceData) => ({
        ...instance,
        settings: { colorAccent: '#00ff00' },
      }),
    ],
  ])('changes nothing when the theme’s migration %s', async (_, migrate) => {
    const { bed, id } = await storeOf(migrate);

    expect(await bed.useCases.prepareUpdate(bed.storeId, id, 'Mine 2')).toMatchObject({
      error: { code: 'conflict', meta: { reason: 'theme_update_failed' } },
    });
    expect(await bed.useCases.list(null, 10)).toHaveLength(1);
    expect(bed.failedUpdates).toMatchObject([{ theme: 'base', to: '2.0.0' }]);
  });

  it('stays within the plan, and in the store', async () => {
    const { bed, id } = await storeOf();
    bed.maxInstances = 1;
    expect(await bed.useCases.prepareUpdate(bed.storeId, id, 'Mine 2')).toMatchObject({
      error: { code: 'plan_limit_exceeded' },
    });
    expect(await bed.useCases.prepareUpdate(bed.storeId, NOBODY, 'Mine 2')).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

import { ALTERNATE_TEMPLATES_MAX as CONTRACT_TEMPLATES_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { BASE_THEME } from '@sb/theme-base/package';
import { beforeEach, describe, expect, it } from 'vitest';

import { createThemesTestbed, type ThemesTestbed } from '../test-support/testbed.ts';
import { ALTERNATE_TEMPLATES_MAX, editorLocale } from './themes.ts';

let bed: ThemesTestbed;

beforeEach(() => {
  bed = createThemesTestbed();
});

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

async function provisioned(): Promise<Uuid> {
  expect(await bed.useCases.provisionDefault()).toBe(true);
  const [published] = await bed.useCases.list(null, 10);
  if (published === undefined) throw new Error('No theme');
  return published.instance.id;
}

const richText = (settings: object) => ({
  schemaVersion: 1,
  sections: { intro: { type: 'rich-text', settings } },
  order: ['intro'],
});

describe('provisioning', () => {
  it('installs the default theme as published, with every default template, once', async () => {
    const id = await provisioned();
    const view = value(await bed.useCases.get(id));
    expect(view.instance).toMatchObject({ name: 'Base', role: 'published', major: 1, version: 1 });
    expect(view.theme.slug).toBe('base');
    // The version this build ships.
    expect(view.current.version).toBe(BASE_THEME.manifest.version);
    expect(value(await bed.useCases.templates(id)).map(({ key }) => key)).toHaveLength(14);
    expect(await bed.useCases.provisionDefault()).toBe(false);
    expect(bed.themes.instances.size).toBe(1);
  });
});

describe('custom CSS (THM-012)', () => {
  it('is a setting of the theme, refused with its reason when it may not be used', async () => {
    const id = await provisioned();
    const { version } = value(await bed.useCases.settings(id));
    const customCss = '.hero { letter-spacing: 0.02em }';
    const saved = value(await bed.useCases.replaceSettings(id, version, { customCss }));
    expect(saved).toMatchObject({ kind: 'done', value: { settings: { customCss } } });

    const refused = await bed.useCases.replaceSettings(id, version + 1, {
      customCss: '@import url("https://evil.example/x.css");',
    });
    expect(refused).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [{ path: 'settings.customCss', code: 'css_not_allowed' }],
      },
    });
  });
});

describe('alternate templates (THM-010)', () => {
  it('begin as the usual one, in the working copy, and are published with it', async () => {
    const id = await provisioned();
    const wide = value(await bed.useCases.createTemplate(id, { type: 'page', name: 'wide' }));
    expect(wide).toMatchObject({ key: 'page.wide', version: 1 });
    expect(wide.document).toEqual(value(await bed.useCases.template(id, 'page')).document);
    const shown = await bed.shown.published();
    if (shown === null) throw new Error('Published');
    expect(await bed.shown.templateKeys(shown)).not.toContain('page.wide');
    value(await bed.useCases.publish(id, { type: 'system' }));
    const after = await bed.shown.published();
    if (after === null) throw new Error('Published');
    expect(await bed.shown.templateKeys(after)).toContain('page.wide');
    // Another one may begin as an alternate of its type, not of another.
    const copy = { type: 'page', name: 'wider', copyOf: 'page.wide' };
    expect(await bed.useCases.createTemplate(id, copy)).toMatchObject({ ok: true });
    expect(
      await bed.useCases.createTemplate(id, { ...copy, name: 'x', copyOf: 'product' }),
    ).toMatchObject({ error: { issues: [{ path: 'copyOf' }] } });
    expect(
      await bed.useCases.createTemplate(id, { ...copy, name: 'x', copyOf: 'page.none' }),
    ).toMatchObject({ error: { code: 'not_found' } });
    expect(await bed.useCases.createTemplate(id, copy)).toMatchObject({
      error: { issues: [{ path: 'name', code: 'taken' }] },
    });
  });

  it('are deleted at their version; the usual ones are not', async () => {
    const id = await provisioned();
    value(await bed.useCases.createTemplate(id, { type: 'product', name: 'gift' }));
    expect(await bed.useCases.deleteTemplate(id, 'product.gift', 9)).toMatchObject({
      value: { kind: 'conflict', current: { key: 'product.gift' } },
    });
    expect(await bed.useCases.deleteTemplate(id, 'product.gift', 1)).toMatchObject({
      value: { kind: 'done' },
    });
    expect(await bed.useCases.deleteTemplate(id, 'product.gift', 1)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await bed.useCases.deleteTemplate(id, 'product', 1)).toMatchObject({
      error: { code: 'conflict' },
    });
  });

  it('are at most as many as the contract says', async () => {
    expect(ALTERNATE_TEMPLATES_MAX).toBe(CONTRACT_TEMPLATES_MAX);
    const id = await provisioned();
    for (let n = 0; n < ALTERNATE_TEMPLATES_MAX; n += 1) {
      value(await bed.useCases.createTemplate(id, { type: 'page', name: `p${String(n)}` }));
    }
    expect(await bed.useCases.createTemplate(id, { type: 'page', name: 'more' })).toMatchObject({
      error: { code: 'conflict' },
    });
  });
});

describe('the manifest for an editor (P3.6.3)', () => {
  it('has the schemas of the instance’s version and the theme’s text', async () => {
    const id = await provisioned();
    const view = value(await bed.useCases.manifest(id, 'de-AT'));

    expect(view.manifest).toBe(BASE_THEME.manifest);
    expect(view.locale).toBe('en');
    expect(view.messages).toMatchObject({ settings: { colorAccent: 'Accent' } });
  });

  it('picks the same tag, then its language, then the theme’s own', () => {
    const locales = ['en', 'pt', 'pt-BR'];

    expect(editorLocale(locales, 'en', 'PT-br')).toBe('pt-BR');
    expect(editorLocale(locales, 'en', 'pt-PT')).toBe('pt');
    expect(editorLocale(locales, 'en', 'fr')).toBe('en');
    expect(editorLocale(locales, 'en', null)).toBe('en');
  });

  it('is not found for an instance of another store or none', async () => {
    const result = await bed.useCases.manifest(
      '0193b6d4-0000-7000-8000-00000000ffff' as Uuid,
      null,
    );
    expect(result.ok).toBe(false);
  });
});

describe('install', () => {
  it('adds a draft of a catalog theme, by the newest major unless another is named', async () => {
    const view = value(
      await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId, name: 'Holiday' }),
    );
    expect(view.instance).toMatchObject({ name: 'Holiday', role: 'draft', major: 1 });
    const named = value(
      await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId, major: 1 }),
    );
    expect(named.instance.name).toBe('Base');
  });

  it('refuses an unknown theme or major, and more themes than the plan allows', async () => {
    expect(await bed.useCases.install(bed.storeId, { themeId: bed.storeId })).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(
      await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId, major: 7 }),
    ).toMatchObject({
      ok: false,
      error: { code: 'validation_error', issues: [{ path: 'major' }] },
    });
    await provisioned();
    bed.maxInstances = 1;
    expect(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId })).toMatchObject({
      ok: false,
      error: { code: 'plan_limit_exceeded' },
    });
  });
});

describe('editing the published theme', () => {
  it('writes to a working copy made on the first change, with the versions the client read', async () => {
    const id = await provisioned();
    const before = value(await bed.useCases.settings(id));
    expect(before).toEqual({ settings: {}, version: 1 });

    const changed = value(await bed.useCases.replaceSettings(id, 1, { colorAccent: '#ff0000' }));
    expect(changed).toEqual({
      kind: 'done',
      value: { settings: { colorAccent: '#ff0000' }, version: 2 },
    });
    // Shoppers' theme is untouched; reading it again reads the working copy.
    expect(bed.themes.instances.get(id)?.settings).toEqual({});
    expect(value(await bed.useCases.settings(id))).toEqual(
      changed.kind === 'done' && changed.value,
    );
    expect(value(await bed.useCases.get(id)).instance.hasWorkingCopy).toBe(true);
    expect((await bed.useCases.list(null, 10)).map(({ instance }) => instance.id)).toEqual([id]);

    const index = value(await bed.useCases.template(id, 'index'));
    const replaced = value(
      await bed.useCases.replaceTemplate(id, 'index', index.version, richText({ heading: 'Hi' })),
    );
    expect(replaced).toMatchObject({ kind: 'done', value: { key: 'index', version: 2 } });
    expect(bed.themes.instances.size).toBe(2);
  });

  it('answers a stale version with the current state, and makes no working copy for it', async () => {
    const id = await provisioned();
    expect(value(await bed.useCases.replaceSettings(id, 9, {}))).toEqual({
      kind: 'conflict',
      current: { settings: {}, version: 1 },
    });
    expect(value(await bed.useCases.replaceTemplate(id, 'index', 9, richText({})))).toMatchObject({
      kind: 'conflict',
      current: { key: 'index', version: 1 },
    });
    expect(bed.themes.instances.size).toBe(1);

    value(await bed.useCases.replaceSettings(id, 1, {}));
    expect(value(await bed.useCases.replaceSettings(id, 1, {}))).toEqual({
      kind: 'conflict',
      current: { settings: {}, version: 2 },
    });
    expect(value(await bed.useCases.replaceTemplate(id, 'index', 5, richText({})))).toMatchObject({
      kind: 'conflict',
      current: { version: 1 },
    });
  });

  it('rejects invalid settings and documents with the path of each problem', async () => {
    const id = await provisioned();
    expect(
      await bed.useCases.replaceSettings(id, 1, { colorAccent: 'red', pageWidth: 65, nope: 1 }),
    ).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [
          { path: 'settings.colorAccent', code: 'invalid_format' },
          { path: 'settings.pageWidth', code: 'not_on_step' },
          { path: 'settings.nope', code: 'unknown_setting' },
        ],
      },
    });
    const invalid = {
      schemaVersion: 1,
      sections: {
        a: { type: 'header' },
        b: { type: 'rich-text', settings: { alignment: 'left' } },
      },
      order: ['a', 'b', 'c'],
    };
    expect(await bed.useCases.replaceTemplate(id, 'index', 1, invalid)).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [
          { path: 'document.order[2]', code: 'unknown_in_order' },
          { path: 'document.sections.a.type', code: 'section_not_allowed' },
          { path: 'document.sections.b.settings.alignment', code: 'not_an_option' },
        ],
      },
    });
    expect(bed.themes.instances.size).toBe(1);
  });

  it('sanitizes rich text before it is stored', async () => {
    const id = await provisioned();
    const done = value(
      await bed.useCases.replaceTemplate(
        id,
        'index',
        1,
        richText({ body: '<p>Hi</p><script>alert(1)</script>' }),
      ),
    );
    expect(done.kind === 'done' && done.value.document).toMatchObject({
      sections: { intro: { settings: { body: '<p>Hi</p>' } } },
    });
  });

  it('does not find a template the theme lacks, nor a theme that is not there', async () => {
    const id = await provisioned();
    expect(await bed.useCases.template(id, 'product.gift')).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    expect(await bed.useCases.replaceTemplate(id, 'product.gift', 1, richText({}))).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
    for (const result of [
      await bed.useCases.get(bed.storeId),
      await bed.useCases.settings(bed.storeId),
      await bed.useCases.templates(bed.storeId),
      await bed.useCases.template(bed.storeId, 'index'),
      await bed.useCases.replaceSettings(bed.storeId, 1, {}),
      await bed.useCases.replaceTemplate(bed.storeId, 'index', 1, {}),
      await bed.useCases.rename(bed.storeId, 1, 'x'),
      await bed.useCases.remove(bed.storeId, 1),
      await bed.useCases.publish(bed.storeId, { type: 'system' }),
    ]) {
      expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
    }
  });

  it('applies a patch to what the client read, and checks the outcome (P5.1.2)', async () => {
    const id = await provisioned();
    const change = [{ op: 'add', path: '/colorAccent', value: '#ff0000' }] as const;
    expect(value(await bed.useCases.patchSettings(id, 1, change))).toEqual({
      kind: 'done',
      value: { settings: { colorAccent: '#ff0000' }, version: 2 },
    });
    expect(value(await bed.useCases.patchSettings(id, 1, change))).toMatchObject({
      kind: 'conflict',
      current: { version: 2 },
    });
    expect(
      await bed.useCases.patchSettings(id, 2, [
        { op: 'replace', path: '/colorAccent', value: 'red' },
      ]),
    ).toMatchObject({ ok: false, error: { issues: [{ path: 'settings.colorAccent' }] } });

    const [first] = value(await bed.useCases.template(id, 'index')).document.order as string[];
    const hidden = value(
      await bed.useCases.patchTemplate(id, 'index', 1, [
        { op: 'add', path: `/sections/${String(first)}/disabled`, value: true },
      ]),
    );
    expect(hidden).toMatchObject({
      kind: 'done',
      value: { version: 2, document: { sections: { [String(first)]: { disabled: true } } } },
    });
    expect(value(await bed.useCases.patchTemplate(id, 'index', 1, []))).toMatchObject({
      kind: 'conflict',
      current: { version: 2 },
    });
    expect(
      await bed.useCases.patchTemplate(id, 'index', 2, [
        { op: 'test', path: '/schemaVersion', value: 1 },
        { op: 'remove', path: '/sections/none' },
      ]),
    ).toMatchObject({ ok: false, error: { issues: [{ path: 'patch[1]', code: 'cannot_apply' }] } });
    // An order that names a section no longer there is no valid template.
    expect(
      await bed.useCases.patchTemplate(id, 'index', 2, [
        { op: 'remove', path: `/sections/${String(first)}` },
      ]),
    ).toMatchObject({ ok: false, error: { issues: [{ code: 'unknown_in_order' }] } });
  });

  it('holds a changed structure to the theme’s rules, whoever sends it (P5.2.4)', async () => {
    const id = await provisioned();
    const add = (type: string, count = 1) =>
      Array.from({ length: count }, (_, index) => `added-${String(index)}`).flatMap((key) => [
        { op: 'add', path: `/sections/${key}`, value: { type } } as const,
        { op: 'add', path: '/order/-', value: key } as const,
      ]);
    for (const [key, patch, code] of [
      ['group.header', add('header'), 'too_many_of_type'],
      ['index', add('product-main'), 'section_not_allowed'],
      ['index', add('rich-text', 25), 'too_many_sections'],
    ] as const) {
      expect(await bed.useCases.patchTemplate(id, key, 1, patch)).toMatchObject({
        ok: false,
        error: { issues: [{ code }] },
      });
    }
    const named = await bed.useCases.patchTemplate(id, 'index', 1, [
      ...add('rich-text'),
      { op: 'add', path: '/sections/added-0/name', value: 'Our story' },
    ]);
    expect(value(named)).toMatchObject({
      kind: 'done',
      value: { document: { sections: { 'added-0': { name: 'Our story' } } } },
    });
  });

  it('refuses an edit whose working copy a publish removed meanwhile', async () => {
    const id = await provisioned();
    value(await bed.useCases.replaceSettings(id, 1, {}));
    const copy = await bed.themes.workingCopyOf(id);
    if (copy === null) throw new Error('No working copy');
    bed.themes.vanishOnLock.add(copy.id);
    expect(await bed.useCases.replaceSettings(id, 2, {})).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('refuses an edit of a draft that a concurrent publish made the published theme', async () => {
    await provisioned();
    const draft = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    bed.themes.publishOnLock.add(draft.instance.id);
    expect(
      await bed.useCases.replaceTemplate(draft.instance.id, 'index', 1, richText({ heading: 'x' })),
    ).toMatchObject({ ok: false, error: { code: 'conflict' } });
    expect(bed.themes.documents.get(draft.instance.id)?.get('index')?.version).toBe(1);
  });

  it('does not reach a working copy by its own identifier', async () => {
    const id = await provisioned();
    value(await bed.useCases.replaceSettings(id, 1, {}));
    const copy = await bed.themes.workingCopyOf(id);
    expect(await bed.useCases.get(copy?.id ?? id)).toMatchObject({ ok: false });
  });
});

describe('publishing', () => {
  it('replaces the published theme by its working copy, and records it', async () => {
    const id = await provisioned();
    value(await bed.useCases.replaceSettings(id, 1, { colorAccent: '#00ff00' }));
    value(await bed.useCases.replaceTemplate(id, 'index', 1, richText({ heading: 'New' })));

    const published = value(await bed.useCases.publish(id, { type: 'user', id: bed.storeId }));
    expect(published.instance).toMatchObject({
      role: 'published',
      settings: { colorAccent: '#00ff00' },
      version: 2,
      hasWorkingCopy: false,
    });
    expect(bed.themes.instances.size).toBe(1);
    expect(value(await bed.useCases.template(id, 'index'))).toMatchObject({
      version: 2,
      document: richText({ heading: 'New' }),
    });
    // A template that did not change keeps its version.
    expect(value(await bed.useCases.template(id, 'product')).version).toBe(1);
    expect(bed.themes.kept).toMatchObject([
      // The state the store was provisioned with, which this publish replaces.
      { instanceId: id, kind: 'publish', createdBy: null, snapshot: { settings: {} } },
      {
        instanceId: id,
        kind: 'publish',
        createdBy: bed.storeId,
        snapshot: { settings: { colorAccent: '#00ff00' } },
      },
    ]);
    expect(bed.events).toMatchObject([{ instance: { id }, previous: null }]);
  });

  it('has nothing to publish for the published theme without changes', async () => {
    const id = await provisioned();
    expect(await bed.useCases.publish(id, { type: 'system' })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('makes a draft the published theme, and the one before a draft', async () => {
    const old = await provisioned();
    const draft = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    value(await bed.useCases.replaceSettings(draft.instance.id, 1, { colorText: '#000000' }));

    const published = value(await bed.useCases.publish(draft.instance.id, { type: 'system' }));
    expect(published.instance).toMatchObject({
      role: 'published',
      settings: { colorText: '#000000' },
    });
    expect(bed.themes.instances.get(old)?.role).toBe('draft');
    expect(bed.events).toMatchObject([{ instance: { id: draft.instance.id }, previous: old }]);
    expect(bed.themes.kept[0]?.createdBy).toBeNull();
  });

  it('publishes a draft’s working copy with it', async () => {
    const old = await provisioned();
    value(await bed.useCases.replaceSettings(old, 1, { colorText: '#111111' }));
    const draft = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    value(await bed.useCases.publish(draft.instance.id, { type: 'system' }));
    // The theme published before is a draft now, with its unpublished changes still kept.
    expect(value(await bed.useCases.get(old)).instance.hasWorkingCopy).toBe(true);
    const republished = value(await bed.useCases.publish(old, { type: 'system' }));
    expect(republished.instance).toMatchObject({
      role: 'published',
      settings: { colorText: '#111111' },
      hasWorkingCopy: false,
    });
  });

  it('refuses to publish settings or templates that are no longer valid', async () => {
    const id = await provisioned();
    const draft = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    const draftId = draft.instance.id;
    const record = bed.themes.instances.get(draftId);
    if (record === undefined) throw new Error('No draft');
    bed.themes.instances.set(draftId, { ...record, settings: { colorText: 'black' } });
    bed.themes.documents.get(draftId)?.set('index', {
      key: 'index',
      document: { schemaVersion: 1, sections: {}, order: ['x'] },
      version: 1,
      updatedAt: record.updatedAt,
    });
    expect(await bed.useCases.publish(draftId, { type: 'system' })).toMatchObject({
      ok: false,
      error: {
        code: 'validation_error',
        issues: [
          { path: 'settings.colorText', code: 'invalid_format' },
          { path: 'templates.index.order[0]', code: 'unknown_in_order' },
        ],
      },
    });
    expect(bed.themes.instances.get(id)?.role).toBe('published');
    expect(bed.events).toEqual([]);
  });
});

describe('the library', () => {
  it('renames at the expected version, and answers a stale one with the theme', async () => {
    const id = await provisioned();
    expect(value(await bed.useCases.rename(id, 1, 'Main'))).toMatchObject({
      kind: 'done',
      value: { instance: { name: 'Main', version: 2 } },
    });
    expect(value(await bed.useCases.rename(id, 1, 'Other'))).toMatchObject({
      kind: 'conflict',
      current: { instance: { name: 'Main' } },
    });
  });

  it('deletes drafts, never the published theme', async () => {
    const id = await provisioned();
    const draft = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    expect(await bed.useCases.remove(id, 1)).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(value(await bed.useCases.remove(draft.instance.id, 9))).toMatchObject({
      kind: 'conflict',
      current: { instance: { id: draft.instance.id } },
    });
    expect(value(await bed.useCases.remove(draft.instance.id, 1))).toEqual({
      kind: 'done',
      value: undefined,
    });
    expect(await bed.useCases.get(draft.instance.id)).toMatchObject({ ok: false });
  });

  it('lists in pages, oldest first, and has the catalog', async () => {
    const first = await provisioned();
    bed.clock.advance(1000);
    const second = value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId }));
    const [one] = await bed.useCases.list(null, 1);
    expect(one?.instance.id).toBe(first);
    const rest = await bed.useCases.list(
      { createdAt: one?.instance.createdAt ?? new Date(0), id: first },
      10,
    );
    expect(rest.map(({ instance }) => instance.id)).toEqual([second.instance.id]);
    expect((await bed.useCases.catalog()).map(({ slug }) => slug)).toEqual(['base']);
  });
});

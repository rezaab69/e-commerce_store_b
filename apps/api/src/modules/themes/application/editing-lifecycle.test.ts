// Discarding, what a publish would change, revisions and duplicates (P5-WP4).
import { THEME_VERSIONS_MAX } from '@sb/contracts';
import type { Uuid } from '@sb/core';
import { beforeEach, describe, expect, it } from 'vitest';

import { createThemesTestbed, type ThemesTestbed } from '../test-support/testbed.ts';
import type { ThemeActor } from './ports.ts';

const ACCENT = { colorAccent: '#00ff00' };
const NOBODY = '0193b6d4-0000-7000-8000-00000000ffff' as Uuid;

let bed: ThemesTestbed;
let staff: ThemeActor;
/** The store's published theme. */
let id: Uuid;

beforeEach(async () => {
  bed = createThemesTestbed();
  staff = { type: 'user', id: bed.storeId };
  await bed.useCases.provisionDefault();
  const [published] = await bed.useCases.list(null, 1);
  if (published === undefined) throw new Error('No theme');
  id = published.instance.id;
});

function value<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

const richText = (heading: string) => ({
  schemaVersion: 1,
  sections: { news: { type: 'rich-text', settings: { heading } } },
  order: ['news'],
});

const settingsOf = async (theme: Uuid) => value(await bed.useCases.settings(theme));
const indexOf = async (theme: Uuid) => value(await bed.useCases.template(theme, 'index'));

/** Writes at the current version, as an editor does. */
async function setSettings(theme: Uuid, settings: Record<string, unknown>): Promise<number> {
  const { version } = await settingsOf(theme);
  const saved = value(await bed.useCases.replaceSettings(theme, version, settings));
  if (saved.kind !== 'done') throw new Error('Stale');
  return saved.value.version;
}

async function setIndex(theme: Uuid, heading: string): Promise<number> {
  const { version } = await indexOf(theme);
  const saved = value(
    await bed.useCases.replaceTemplate(theme, 'index', version, richText(heading)),
  );
  if (saved.kind !== 'done') throw new Error('Stale');
  return saved.value.version;
}

async function draft(): Promise<Uuid> {
  return value(await bed.useCases.install(bed.storeId, { themeId: bed.baseThemeId })).instance.id;
}

async function publish(theme: Uuid): Promise<void> {
  bed.clock.advance(1_000);
  value(await bed.useCases.publish(theme, staff));
}

/** The revisions of the theme, newest first. */
async function history(theme: Uuid) {
  return value(await bed.useCases.revisions(theme, null, 50));
}

describe('discarding (P5.4.1)', () => {
  it('leaves the theme as it was published', async () => {
    const before = await indexOf(id);
    await setSettings(id, ACCENT);
    await setIndex(id, 'New');
    const view = value(await bed.useCases.discard(id));
    expect(view.instance).toMatchObject({ hasWorkingCopy: false, settings: {} });
    expect((await indexOf(id)).document).toEqual(before.document);
    expect(bed.themes.instances.size).toBe(1);
    expect(bed.themes.kept).toEqual([]);
  });

  it('never gives a version again to another document', async () => {
    const settings = await setSettings(id, ACCENT);
    const index = await setIndex(id, 'New');
    const product = value(await bed.useCases.template(id, 'product')).version;
    value(await bed.useCases.discard(id));
    expect((await settingsOf(id)).version).toBeGreaterThan(settings);
    expect((await indexOf(id)).version).toBeGreaterThan(index);
    // Nothing of it changed, so its `ETag` stays valid.
    expect(value(await bed.useCases.template(id, 'product')).version).toBe(product);
    // A change someone else made of the discarded state is refused, not lost.
    expect(
      value(await bed.useCases.replaceTemplate(id, 'index', index, richText('Later'))).kind,
    ).toBe('conflict');
  });

  it('keeps the versions going through a publish as well', async () => {
    const version = await setIndex(id, 'New');
    await setIndex(id, 'Newer');
    await publish(id);
    expect((await indexOf(id)).version).toBe(version + 1);
  });

  it('has nothing to discard without a working copy', async () => {
    for (const theme of [id, await draft()]) {
      expect(await bed.useCases.discard(theme)).toMatchObject({
        error: { code: 'conflict', meta: { reason: 'nothing_to_discard' } },
      });
    }
    expect(await bed.useCases.discard(NOBODY)).toMatchObject({ error: { code: 'not_found' } });
  });
});

describe('what a publish would change (P5.4.2)', () => {
  it('lists the changes of the published theme', async () => {
    const nothing = { replaces: null, settings: [], templates: [], problems: [] };
    expect(value(await bed.useCases.changes(id))).toEqual(nothing);
    await setSettings(id, ACCENT);
    await setIndex(id, 'New');
    expect(value(await bed.useCases.changes(id))).toMatchObject({
      replaces: null,
      settings: ['colorAccent'],
      templates: [{ key: 'index', added: [{ id: 'news', type: 'rich-text', name: null }] }],
      problems: [],
    });
    await publish(id);
    expect(value(await bed.useCases.changes(id))).toEqual(nothing);
  });

  it('names the theme that a draft would replace', async () => {
    const other = await draft();
    await setSettings(other, ACCENT);
    expect(value(await bed.useCases.changes(other))).toEqual({
      replaces: { id, name: 'Base' },
      settings: [],
      templates: [],
      problems: [],
    });
    expect(await bed.useCases.changes(NOBODY)).toMatchObject({ error: { code: 'not_found' } });
  });

  it('lists what publishing refuses', async () => {
    const other = await draft();
    const record = bed.themes.instances.get(other);
    if (record === undefined) throw new Error('No draft');
    bed.themes.instances.set(other, { ...record, settings: { colorText: 'black' } });
    const { problems } = value(await bed.useCases.changes(other));
    expect(problems).toMatchObject([{ path: 'settings.colorText', code: 'invalid_format' }]);
    expect(await bed.useCases.publish(other, staff)).toMatchObject({ error: { issues: problems } });
  });
});

describe('revisions (P5.4.3)', () => {
  it('keeps each publish, and the state the first one replaced', async () => {
    await setSettings(id, ACCENT);
    await publish(id);
    await setIndex(id, 'New');
    await publish(id);
    const [second, first, original] = await history(id);
    expect([second, first, original]).toMatchObject([
      { kind: 'publish', createdBy: bed.storeId },
      { kind: 'publish', createdBy: bed.storeId },
      { kind: 'publish', createdBy: null },
    ]);
    expect(value(await bed.useCases.revisions(id, second ?? null, 1))).toEqual([first]);
    expect(await bed.useCases.revisions(NOBODY, null, 1)).toMatchObject({ ok: false });
  });

  it('restores one into the working copy, which shoppers see once it is published', async () => {
    const shown = async () => (await bed.shown.published())?.settings;
    await setSettings(id, ACCENT);
    await publish(id);
    await setSettings(id, { colorAccent: '#ff0000' });
    await publish(id);
    const [, first] = await history(id);
    const view = value(await bed.useCases.restore(id, first?.id ?? NOBODY, staff));
    expect(view.instance.hasWorkingCopy).toBe(true);
    expect((await settingsOf(id)).settings).toEqual(ACCENT);
    expect(await shown()).toEqual({ colorAccent: '#ff0000' });
    // Nothing unpublished was replaced, so nothing needs keeping.
    expect(await history(id)).toHaveLength(3);
    await publish(id);
    expect(await shown()).toEqual(ACCENT);
  });

  it('keeps the unpublished changes it replaces', async () => {
    await setSettings(id, ACCENT);
    await publish(id);
    const version = await setIndex(id, 'Unpublished');
    bed.clock.advance(1_000);
    const original = (await history(id)).at(-1);
    value(await bed.useCases.restore(id, original?.id ?? NOBODY, staff));
    expect((await settingsOf(id)).settings).toEqual({});
    expect((await indexOf(id)).version).toBeGreaterThan(version);
    const [replaced] = await history(id);
    expect(replaced).toMatchObject({ kind: 'autosave', createdBy: bed.storeId });
    bed.clock.advance(1_000);
    value(await bed.useCases.restore(id, replaced?.id ?? NOBODY, staff));
    expect((await indexOf(id)).document).toEqual(richText('Unpublished'));
  });

  it('saves the theme as it is under a name, to be restored after other changes', async () => {
    await setSettings(id, ACCENT);
    const saved = value(await bed.useCases.saveVersion(id, 'Before the sale', staff));
    expect(saved).toMatchObject({
      kind: 'manual',
      label: 'Before the sale',
      createdBy: bed.storeId,
    });
    await setSettings(id, { colorAccent: '#0000ff' });
    value(await bed.useCases.restore(id, saved.id, staff));
    expect((await settingsOf(id)).settings).toEqual(ACCENT);
    expect(value(await bed.useCases.revisions(id, null, 10))).toContainEqual(
      expect.objectContaining(saved),
    );
    expect(await bed.useCases.saveVersion(NOBODY, 'Of nothing', staff)).toMatchObject({
      ok: false,
      error: { code: 'not_found' },
    });
  });

  it('keeps only so many saved versions of a theme', async () => {
    for (let index = 0; index < THEME_VERSIONS_MAX; index += 1) {
      value(await bed.useCases.saveVersion(id, `Version ${String(index)}`, staff));
    }
    expect(await bed.useCases.saveVersion(id, 'One more', staff)).toMatchObject({
      ok: false,
      error: { code: 'conflict', meta: { reason: 'theme_version_limit' } },
    });
  });

  it('leaves nothing to publish when it restores what is published', async () => {
    await setSettings(id, ACCENT);
    await publish(id);
    const [published] = await history(id);
    const revision = published?.id ?? NOBODY;
    expect(value(await bed.useCases.restore(id, revision, staff)).instance).toMatchObject({
      hasWorkingCopy: false,
    });
    const version = await setIndex(id, 'Unpublished');
    bed.clock.advance(1_000);
    expect(value(await bed.useCases.restore(id, revision, staff)).instance).toMatchObject({
      hasWorkingCopy: false,
    });
    expect((await indexOf(id)).version).toBeGreaterThan(version);
    expect((await history(id))[0]).toMatchObject({ kind: 'autosave' });
  });

  it('restores into a draft itself, and keeps what it held once', async () => {
    const other = await draft();
    await publish(other);
    // The draft is now the theme published before.
    await publish(id);
    const [published] = await history(other);
    await setSettings(other, ACCENT);
    bed.clock.advance(1_000);
    value(await bed.useCases.restore(other, published?.id ?? NOBODY, staff));
    expect((await settingsOf(other)).settings).toEqual({});
    expect((await history(other)).map(({ kind }) => kind)).toEqual(['autosave', 'publish']);
    // What it holds now is in the history already.
    bed.clock.advance(1_000);
    const [kept] = await history(other);
    value(await bed.useCases.restore(other, kept?.id ?? NOBODY, staff));
    expect((await settingsOf(other)).settings).toEqual(ACCENT);
  });

  it('keeps a template that the revision does not know', async () => {
    await setSettings(id, ACCENT);
    await publish(id);
    const revision = bed.themes.kept[0];
    if (revision === undefined) throw new Error('No revision');
    const known = Object.fromEntries(
      Object.entries(revision.snapshot.templates).filter(([key]) => key !== 'product'),
    );
    bed.themes.kept[0] = { ...revision, snapshot: { settings: {}, templates: known } };
    value(await bed.useCases.restore(id, revision.id, staff));
    expect(value(await bed.useCases.templates(id)).map(({ key }) => key)).toContain('product');
  });

  it('finds no revision of another theme', async () => {
    await setSettings(id, ACCENT);
    await publish(id);
    const [published] = await history(id);
    const other = await draft();
    expect(await bed.useCases.restore(other, published?.id ?? NOBODY, staff)).toMatchObject({
      error: { code: 'not_found' },
    });
    expect(await bed.useCases.restore(NOBODY, published?.id ?? NOBODY, staff)).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

describe('duplicating (P5.4.4)', () => {
  it('adds a draft with the unpublished changes, which goes its own way', async () => {
    await setSettings(id, ACCENT);
    await setIndex(id, 'New');
    const copy = value(await bed.useCases.duplicate(bed.storeId, id, 'Copy of Base')).instance;
    expect(copy).toMatchObject({
      name: 'Copy of Base',
      role: 'draft',
      major: 1,
      settings: ACCENT,
      version: 1,
      hasWorkingCopy: false,
    });
    expect(await indexOf(copy.id)).toMatchObject({ document: richText('New'), version: 1 });
    await setIndex(copy.id, 'Of the copy');
    expect((await indexOf(id)).document).toEqual(richText('New'));
  });

  it('stays within the plan', async () => {
    bed.maxInstances = 1;
    expect(await bed.useCases.duplicate(bed.storeId, id, 'Copy')).toMatchObject({
      error: { code: 'plan_limit_exceeded' },
    });
    expect(await bed.useCases.duplicate(bed.storeId, NOBODY, 'Copy')).toMatchObject({
      error: { code: 'not_found' },
    });
  });
});

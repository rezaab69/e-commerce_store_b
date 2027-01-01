// The theme routes over memory: what they answer, against the contracts, and what the audit log is
// told. The same routes over HTTP, PostgreSQL and Valkey are in themes.int.test.ts.
import {
  createPreviewLink,
  getTheme,
  getThemeCatalog,
  getThemeChanges,
  getThemeManifest,
  listPreviewLinks,
  listThemeRevisions,
  listThemes,
  listThemeTemplates,
} from '@sb/contracts';
import { encodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { collectAuditNotes } from '../../../runtime/audit/audit-notes.ts';
import { AppErrorException } from '../../../runtime/http/problem-filter.ts';
import { createThemesTestbed, type ThemesTestbed } from '../test-support/testbed.ts';
import { ThemesController } from './themes.controller.ts';

const input = (parts: object) => parts as never;
const ADA = '0193b6d4-0000-7000-8000-00000000aaaa' as Uuid;
const SAM = '0193b6d4-0000-7000-8000-00000000bbbb' as Uuid;
const GONE = '0193b6d4-0000-7000-8000-00000000cccc' as Uuid;

let bed: ThemesTestbed;
let routes: ThemesController;
let store: never;
/** The published theme of the store, as clients name it. */
let themeId: string;
const names = new Map([
  [ADA, { name: 'Ada Lovelace' }],
  [SAM, { name: 'Sam Reed' }],
]);
const announce = vi.fn();

const theme = (id = themeId) => input({ params: { themeId: id } });
const history = (query: object = {}) =>
  routes.listThemeRevisions(input({ params: { themeId }, query: { limit: 10, ...query } }));

async function setSettings(settings: object, expectedVersion?: number) {
  const { version } = await routes.getThemeSettings(theme());
  return routes.updateThemeSettings(
    input({
      params: { themeId },
      body: { settings },
      expectedVersion: expectedVersion ?? version,
    }),
  );
}

async function publish() {
  bed.clock.advance(1_000);
  return routes.publishTheme(theme(), store);
}

beforeEach(async () => {
  bed = createThemesTestbed();
  await bed.useCases.provisionDefault();
  announce.mockReset().mockResolvedValue([]);
  store = { storeId: bed.storeId, actor: { kind: 'user', userId: ADA } } as never;
  routes = new ThemesController(
    bed.useCases,
    { create: () => Promise.reject(new Error('Not used here')) } as never,
    bed.links,
    { announce },
    { byIds: () => Promise.resolve(names) } as never,
    { run: (_store: unknown, work: () => unknown) => work() } as never,
  );
  const library = await routes.listThemes(input({ query: { limit: 10 } }));
  themeId = library.data[0]?.id ?? '';
});

describe('the theme library', () => {
  it('is answered as its contract says, a page at a time', async () => {
    const catalog = await routes.getThemeCatalog(input({ query: {} }));
    expect(getThemeCatalog.responses[200].parse(catalog)).toEqual(catalog);
    bed.clock.advance(1_000);
    const installed = await routes.installTheme(
      input({ body: { themeId: catalog.data[0]?.id, name: 'Winter' } }),
      store,
    );
    expect(installed).toMatchObject({ name: 'Winter', role: 'draft' });
    const list = (query: object) => routes.listThemes(input({ query: { limit: 1, ...query } }));
    const first = await list({});
    expect(listThemes.responses[200].parse(first)).toEqual(first);
    expect(first.data.map(({ id }) => id)).toEqual([themeId]);
    const next = await list({ cursor: first.page.nextCursor });
    expect(next).toMatchObject({ data: [{ id: installed.id }], page: { hasMore: false } });
  });

  it('renames and deletes only at the version the client read', async () => {
    const copy = await routes.duplicateTheme(
      input({ params: { themeId }, body: { name: 'Copy' } }),
      store,
    );
    expect(getTheme.responses[200].parse(copy)).toEqual(copy);
    const at = (expectedVersion: number) =>
      input({ params: { themeId: copy.id }, body: { name: 'Winter' }, expectedVersion });
    await expect(routes.updateTheme(at(1))).resolves.toMatchObject({ name: 'Winter', version: 2 });
    const stale = { current: { id: copy.id, name: 'Winter', version: 2 } };
    await expect(routes.updateTheme(at(1))).rejects.toMatchObject(stale);
    await expect(routes.deleteTheme(at(1))).rejects.toMatchObject(stale);
    await routes.deleteTheme(at(2));
    await expect(routes.getTheme(theme(copy.id))).rejects.toBeInstanceOf(AppErrorException);
  });

  it('does not find what an identifier of another kind names', async () => {
    const product = encodeTypeId(ID_PREFIXES.product, ADA);
    await expect(routes.getTheme(theme(product))).rejects.toBeInstanceOf(AppErrorException);
  });

  it('answers the manifest and the templates as their contracts say', async () => {
    const manifest = await routes.getThemeManifest(
      input({ params: { themeId }, query: { locale: 'en' } }),
    );
    expect(getThemeManifest.responses[200].parse(manifest)).toEqual(manifest);
    const templates = await routes.listThemeTemplates(theme());
    expect(listThemeTemplates.responses[200].parse(templates)).toEqual(templates);
    expect(templates.data.map(({ key }) => key)).toContain('index');
  });
});

describe('editing a theme', () => {
  it('answers a stale change with what is there now, for the editor to build on (P5.4.6)', async () => {
    await setSettings({ colorAccent: '#00ff00' });
    await expect(setSettings({}, 1)).rejects.toMatchObject({
      current: { settings: { colorAccent: '#00ff00' }, version: 2 },
    });
    const patch = (expectedVersion: number) =>
      routes.patchThemeSettings(
        input({
          params: { themeId },
          body: { patch: [{ op: 'add', path: '/colorText', value: '#111111' }] },
          expectedVersion,
        }),
      );
    await expect(patch(1)).rejects.toMatchObject({ current: { version: 2 } });
    const { result, notes } = await collectAuditNotes(() => patch(2));
    expect(result.settings).toEqual({ colorAccent: '#00ff00', colorText: '#111111' });
    expect(notes).toEqual({ settings: 'colorText' });
  });

  it('does the same for a template', async () => {
    const at = { params: { themeId, key: 'index' } };
    const { document } = await routes.getThemeTemplate(input(at));
    const replace = () =>
      routes.updateThemeTemplate(input({ ...at, body: { document }, expectedVersion: 1 }));
    await expect(replace()).resolves.toMatchObject({ key: 'index', version: 2 });
    await expect(replace()).rejects.toMatchObject({ current: { key: 'index', version: 2 } });
    const [section] = Object.keys(document.sections as object);
    const hide = [{ op: 'add', path: `/sections/${section ?? ''}/disabled`, value: true }];
    const patch = (expectedVersion: number) =>
      routes.patchThemeTemplate(input({ ...at, body: { patch: hide }, expectedVersion }));
    await expect(patch(1)).rejects.toMatchObject({ current: { version: 2 } });
    await expect(patch(2)).resolves.toMatchObject({ version: 3 });
  });

  it('answers what a publish would change, and discards it', async () => {
    await setSettings({ colorAccent: '#00ff00' });
    const changes = await routes.getThemeChanges(theme());
    expect(getThemeChanges.responses[200].parse(changes)).toEqual(changes);
    expect(changes).toMatchObject({ replaces: null, settings: ['colorAccent'], problems: [] });
    await expect(routes.discardThemeChanges(theme())).resolves.toMatchObject({
      hasUnpublishedChanges: false,
    });
    const copy = await routes.duplicateTheme(
      input({ params: { themeId }, body: { name: 'Copy' } }),
      store,
    );
    await expect(routes.getThemeChanges(theme(copy.id))).resolves.toMatchObject({
      replaces: { id: themeId },
    });
  });
});

describe('the history of a theme (P5.4.3)', () => {
  it('says who published, page by page, and restores what it names', async () => {
    await setSettings({ colorAccent: '#00ff00' });
    await publish();
    const first = await history({ limit: 1 });
    expect(listThemeRevisions.responses[200].parse(first)).toEqual(first);
    expect(first.data).toMatchObject([{ kind: 'publish', createdBy: { name: 'Ada Lovelace' } }]);
    const next = await history({ limit: 1, cursor: first.page.nextCursor });
    // The state the store began with, which nobody published.
    expect(next).toMatchObject({ data: [{ createdBy: null }], page: { hasMore: false } });

    const revisionId = next.data[0]?.id ?? '';
    const { result, notes } = await collectAuditNotes(() =>
      routes.restoreThemeRevision(input({ params: { themeId, revisionId } }), store),
    );
    expect(result).toMatchObject({ id: themeId, hasUnpublishedChanges: true });
    expect(notes).toMatchObject({ revision: revisionId });
    await expect(routes.getThemeSettings(theme())).resolves.toMatchObject({ settings: {} });
  });

  it('take a version under a name, which the audit log has too', async () => {
    const { result, notes } = await collectAuditNotes(() =>
      routes.createThemeRevision(input({ params: { themeId }, body: { label: 'Spring' } }), store),
    );
    expect(result).toMatchObject({
      kind: 'manual',
      label: 'Spring',
      createdBy: { name: 'Ada Lovelace' },
    });
    expect(notes).toMatchObject({ name: 'Spring' });
  });

  it('names nobody whose account is gone', async () => {
    store = { storeId: bed.storeId, actor: { kind: 'user', userId: GONE } } as never;
    await setSettings({ colorAccent: '#00ff00' });
    await publish();
    expect((await history()).data[0]?.createdBy).toEqual({ name: null });
  });
});

describe('preview links (P5.4.5)', () => {
  it('tell their token once: neither the list nor the audit log has it', async () => {
    const { result, notes } = await collectAuditNotes(() =>
      routes.createPreviewLink(input({ params: { themeId }, body: { expiresInDays: 7 } }), store),
    );
    expect(createPreviewLink.responses[201].parse(result)).toEqual(result);
    expect(result.link.expiresAt).toBe('2026-12-17T10:00:00.000Z');
    const listed = await routes.listPreviewLinks(theme());
    expect(listPreviewLinks.responses[200].parse(listed)).toEqual({ data: [result.link] });
    expect(JSON.stringify([listed, notes, bed.storedLinks.stored])).not.toContain(result.token);
    expect(bed.storedLinks.stored[0]?.createdBy).toBe(ADA);

    const revoke = () =>
      routes.revokePreviewLink(input({ params: { themeId, linkId: result.link.id } }));
    await revoke();
    await expect(routes.listPreviewLinks(theme())).resolves.toEqual({ data: [] });
    await expect(revoke()).rejects.toBeInstanceOf(AppErrorException);
  });
});

describe('presence (P5.4.6)', () => {
  it('names the others who have an account, and asks nothing about an unknown theme', async () => {
    announce.mockResolvedValue([SAM, GONE]);
    await expect(routes.announceThemePresence(theme(), store)).resolves.toEqual({
      others: [{ name: 'Sam Reed' }],
    });
    expect(announce).toHaveBeenCalledExactlyOnceWith(bed.storeId, expect.any(String), ADA);
    const unknown = encodeTypeId(ID_PREFIXES.themeInstance, GONE);
    await expect(routes.announceThemePresence(theme(unknown), store)).rejects.toBeInstanceOf(
      AppErrorException,
    );
    expect(announce).toHaveBeenCalledOnce();
  });
});

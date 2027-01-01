// Themes end to end (P3-WP2 Verify): HTTP into the API with PostgreSQL and Valkey in containers,
// and — for more concurrent publishes than the Admin API's rate limit lets one session send — the
// module's use cases in the API's own units of work, as a request runs them. Tables are read as
// the system role to see what was stored: instances, templates, revisions and the outbox.
import { decodeTypeId, ID_PREFIXES, type Uuid } from '@sb/core';
import { BASE_THEME } from '@sb/theme-base/package';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { type Harness, type Merchant, startHarness } from '../../../test/api-harness.ts';
import { shipUpdatableTheme } from '../../../test/updatable-theme.ts';
import { UnitOfWork } from '../../runtime/database/unit-of-work.ts';
import type { ThemeUseCases } from './application/themes.ts';
import { THEME_USE_CASES } from './themes.tokens.ts';

const services = inject('testServices');

let harness: Harness;
let system: Pool;
let merchant: Merchant;
let useCases: ThemeUseCases;
let units: UnitOfWork;

beforeAll(async () => {
  harness = await startHarness();
  system = new Pool({ connectionString: services.database.system });
  merchant = await harness.merchantWithStore('themes');
  useCases = harness.api.get<ThemeUseCases>(THEME_USE_CASES, { strict: false });
  units = harness.api.get(UnitOfWork, { strict: false });
});

// One session makes every request of this file: a fast machine would spend its burst.
beforeEach(() => harness.resetRateLimits());

afterAll(async () => {
  await harness.close();
  await system.end();
});

function path(suffix = ''): string {
  return `/admin/v1/stores/${merchant.storeId}/themes${suffix}`;
}

function instanceUuid(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.themeInstance, id);
  if (!decoded.ok) throw new Error(`Not a theme instance: ${id}`);
  return decoded.value;
}

const ifMatch = (version: unknown) => ({ 'if-match': `"${String(version)}"` });

interface ThemeBody {
  readonly id: string;
  readonly role: string;
  readonly name: string;
  readonly version: number;
  readonly hasUnpublishedChanges: boolean;
}

async function library(): Promise<ThemeBody[]> {
  const reply = await harness.call('GET', path(), { cookie: merchant.cookie });
  expect(reply.status, reply.text).toBe(200);
  return reply.body.data as ThemeBody[];
}

async function published(): Promise<ThemeBody> {
  const found = (await library()).find(({ role }) => role === 'published');
  if (found === undefined) throw new Error('The store has no published theme');
  return found;
}

async function install(name: string): Promise<ThemeBody> {
  const catalog = await harness.call('GET', path('/catalog'), { cookie: merchant.cookie });
  const [theme] = catalog.body.data as { id: string }[];
  const reply = await harness.call('POST', path(), {
    cookie: merchant.cookie,
    body: { themeId: theme?.id, name },
  });
  expect(reply.status, reply.text).toBe(201);
  return reply.body as unknown as ThemeBody;
}

async function remove(theme: ThemeBody): Promise<void> {
  const current = await harness.call('GET', path(`/${theme.id}`), { cookie: merchant.cookie });
  if (current.status === 404) return;
  const reply = await harness.call('DELETE', path(`/${theme.id}`), {
    cookie: merchant.cookie,
    headers: ifMatch(current.body.version),
  });
  expect(reply.status, reply.text).toBe(204);
}

async function rows(sql: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  return (await system.query<Record<string, unknown>>(sql, values)).rows;
}

async function publishedRows(): Promise<{ id: string }[]> {
  return (await rows(
    `select id from tenant.theme_instances where store_id = $1 and role = 'published'`,
    [merchant.storeUuid],
  )) as { id: string }[];
}

describe('the catalog and provisioning (P3.2.2, P3.2.3)', () => {
  it('records the shipped theme, and gives a new store it as its published theme', async () => {
    const catalog = await harness.call('GET', path('/catalog'), { cookie: merchant.cookie });
    expect(catalog.status, catalog.text).toBe(200);
    expect(catalog.body.data).toEqual([
      expect.objectContaining({
        slug: 'base',
        name: 'Base',
        versions: [{ major: 1, version: BASE_THEME.manifest.version }],
        description: expect.stringMatching(/^An all-rounder/) as string,
        styles: expect.arrayContaining([
          {
            slug: 'midnight',
            name: 'Midnight',
            colors: ['#0f172a', '#1e293b', '#f1f5f9', '#fbbf24', '#0f172a'],
          },
        ]) as unknown[],
      }),
      expect.objectContaining({ slug: 'atelier', name: 'Atelier' }),
      expect.objectContaining({ slug: 'bazaar', name: 'Bazaar' }),
      expect.objectContaining({ slug: 'boutique', name: 'Boutique' }),
    ]);
    expect(
      await rows(
        `select v.version, v.status from platform.theme_versions v
           join platform.themes t on t.id = v.theme_id where t.slug = 'base'`,
      ),
    ).toEqual([{ version: BASE_THEME.manifest.version, status: 'released' }]);

    const theme = await published();
    expect(theme).toMatchObject({ name: 'Base', version: 1, hasUnpublishedChanges: false });
    const templates = await harness.call('GET', path(`/${theme.id}/templates`), {
      cookie: merchant.cookie,
    });
    expect((templates.body.data as { key: string }[]).map(({ key }) => key)).toEqual(
      expect.arrayContaining(['index', 'product', 'cart', 'group.header', 'group.footer']),
    );
    expect(templates.body.data).toHaveLength(14);
  });
});

describe('templates and settings (P3.2.4, THM-014)', () => {
  it('rejects an invalid template with the path of each problem, and stores nothing', async () => {
    const theme = await published();
    const before = await harness.call('GET', path(`/${theme.id}/templates/index`), {
      cookie: merchant.cookie,
    });
    const reply = await harness.call('PUT', path(`/${theme.id}/templates/index`), {
      cookie: merchant.cookie,
      headers: ifMatch(before.body.version),
      body: {
        document: {
          schemaVersion: 1,
          sections: {
            hero: { type: 'rich-text', settings: { alignment: 'diagonal' } },
            top: { type: 'header' },
            gone: { type: 'no-such-section' },
          },
          order: ['hero', 'top', 'gone', 'missing'],
        },
      },
    });

    expect(reply.status, reply.text).toBe(422);
    expect(reply.body.code).toBe('validation_error');
    const paths = (reply.body.errors as { path: string }[]).map(({ path: at }) => at);
    expect(paths).toEqual(
      expect.arrayContaining([
        'document.sections.hero.settings.alignment',
        'document.sections.top.type',
        'document.sections.gone.type',
        'document.order[3]',
      ]),
    );
    expect((await published()).hasUnpublishedChanges).toBe(false);
  });

  it('edits the published theme in a working copy, and publishes it whole', async () => {
    const theme = await published();
    const settings = await harness.call('GET', path(`/${theme.id}/settings`), {
      cookie: merchant.cookie,
    });
    const changed = await harness.call('PUT', path(`/${theme.id}/settings`), {
      cookie: merchant.cookie,
      headers: ifMatch(settings.body.version),
      body: { settings: { colorAccent: '#aa0000', pageWidth: 90 } },
    });
    expect(changed.status, changed.text).toBe(200);
    expect(changed.body).toMatchObject({ version: Number(settings.body.version) + 1 });

    const template = await harness.call('GET', path(`/${theme.id}/templates/index`), {
      cookie: merchant.cookie,
    });
    const replaced = await harness.call('PUT', path(`/${theme.id}/templates/index`), {
      cookie: merchant.cookie,
      headers: ifMatch(template.body.version),
      body: {
        document: {
          schemaVersion: 1,
          sections: {
            intro: {
              type: 'rich-text',
              settings: { heading: 'Welcome', body: '<p>Hi<img src=x onerror=alert(1)></p>' },
            },
          },
          order: ['intro'],
        },
      },
    });
    expect(replaced.status, replaced.text).toBe(200);
    expect(JSON.stringify(replaced.body.document)).not.toContain('onerror');

    // Shoppers still see the published state until it is published.
    const stored = await rows(`select settings from tenant.theme_instances where id = $1`, [
      instanceUuid(theme.id),
    ]);
    expect(stored).toEqual([{ settings: {} }]);
    expect((await published()).hasUnpublishedChanges).toBe(true);
    expect((await library()).filter(({ id }) => id === theme.id)).toHaveLength(1);

    const reply = await harness.call('POST', path(`/${theme.id}/publish`), {
      cookie: merchant.cookie,
    });
    expect(reply.status, reply.text).toBe(200);
    expect(reply.body).toMatchObject({ role: 'published', hasUnpublishedChanges: false });
    expect(
      await rows(`select settings from tenant.theme_instances where store_id = $1`, [
        merchant.storeUuid,
      ]),
    ).toEqual([{ settings: { colorAccent: '#aa0000', pageWidth: 90 } }]);
    const revisions = await rows(
      `select kind, snapshot -> 'settings' as settings from tenant.theme_revisions
        where theme_instance_id = $1`,
      [instanceUuid(theme.id)],
    );
    expect(revisions).toEqual([
      // The state the store was made with, which can be restored too.
      { kind: 'publish', settings: {} },
      { kind: 'publish', settings: { colorAccent: '#aa0000', pageWidth: 90 } },
    ]);
    const events = await rows(
      `select type, actor_type, payload as data from platform.outbox_events
        where aggregate_id = $1`,
      [instanceUuid(theme.id)],
    );
    expect(events).toHaveLength(1);
    expect(events).toMatchObject([
      {
        type: 'theme.published',
        actor_type: 'user',
        data: { themeInstanceId: theme.id, major: 1 },
      },
    ]);

    const again = await harness.call('POST', path(`/${theme.id}/publish`), {
      cookie: merchant.cookie,
    });
    expect(again.status).toBe(409);
  });

  it('changes a template by a patch, in the working copy only (P5.1.2)', async () => {
    const theme = await install('Patched');
    const at = path(`/${theme.id}/templates/index`);
    const before = await harness.call('GET', at, { cookie: merchant.cookie });
    const [first] = (before.body.document as { order: string[] }).order;
    const patch = (version: unknown, operations: unknown[]) =>
      harness.call('PATCH', at, {
        cookie: merchant.cookie,
        headers: ifMatch(version),
        body: { patch: operations },
      });
    const hide = { op: 'add', path: `/sections/${String(first)}/disabled`, value: true };

    const changed = await patch(before.body.version, [hide]);
    expect(changed.status, changed.text).toBe(200);
    expect(changed.body.document).toMatchObject({
      sections: { [String(first)]: { disabled: true } },
    });
    expect((await patch(before.body.version, [hide])).status).toBe(412);
    const refused = await patch(changed.body.version, [{ op: 'remove', path: '/nowhere' }]);
    expect(refused.status).toBe(422);
    expect(refused.body.errors).toMatchObject([{ path: 'patch[0]', code: 'cannot_apply' }]);
    // No value, and the operation left out on purpose.
    for (const operation of [
      { op: 'add', path: '/order/-' },
      { op: 'copy', from: '/sections', path: '/sections/x' },
    ]) {
      expect((await patch(changed.body.version, [operation])).status).toBe(422);
    }
    await remove(theme);
  });

  it('answers a stale version with 412 and the current state', async () => {
    const theme = await published();
    const reply = await harness.call('PUT', path(`/${theme.id}/settings`), {
      cookie: merchant.cookie,
      headers: ifMatch(999),
      body: { settings: {} },
    });
    expect(reply.status, reply.text).toBe(412);
    expect((await published()).hasUnpublishedChanges).toBe(false);
  });
});

describe('the library', () => {
  it('installs drafts, renames them, and never deletes the published theme', async () => {
    const draft = await install('Holiday');
    expect(draft).toMatchObject({ role: 'draft', name: 'Holiday', version: 1 });
    const renamed = await harness.call('PATCH', path(`/${draft.id}`), {
      cookie: merchant.cookie,
      headers: ifMatch(1),
      body: { name: 'Winter' },
    });
    expect(renamed.status, renamed.text).toBe(200);
    expect(renamed.body).toMatchObject({ name: 'Winter', version: 2 });

    const theme = await published();
    const refused = await harness.call('DELETE', path(`/${theme.id}`), {
      cookie: merchant.cookie,
      headers: ifMatch(theme.version),
    });
    expect(refused.status).toBe(409);
    await remove(draft);
    expect((await library()).map(({ id }) => id)).not.toContain(draft.id);
  });
});

describe('publishing under concurrency (P3-WP2 Verify)', () => {
  /** Publishes in its own unit of work, as a request does; the outcome's code, or `ok`. */
  async function publishInUnit(id: Uuid): Promise<string> {
    return units.run(
      { storeId: merchant.storeUuid, actor: { kind: 'system', task: 'themes-concurrency-test' } },
      async () => {
        const result = await useCases.publish(id, { type: 'system' });
        return result.ok ? 'ok' : result.error.code;
      },
    );
  }

  it('keeps exactly one published theme while drafts are published at once', async () => {
    const drafts = [await install('One'), await install('Two')];
    const before = await published();
    const eventsBefore = await rows(
      `select count(*)::int as count from platform.outbox_events
        where store_id = $1 and type = 'theme.published'`,
      [merchant.storeUuid],
    );

    const outcomes = await Promise.all(
      Array.from({ length: 12 }, (_, index) => {
        const target = drafts[index % 2];
        if (target === undefined) throw new Error('No draft');
        return publishInUnit(instanceUuid(target.id));
      }),
    );

    // A publish of a theme that is published already has nothing to publish: 409.
    expect(outcomes.every((code) => code === 'ok' || code === 'conflict')).toBe(true);
    const successes = outcomes.filter((code) => code === 'ok').length;
    expect(successes).toBeGreaterThanOrEqual(2);
    expect(await publishedRows()).toHaveLength(1);
    const eventsAfter = await rows(
      `select count(*)::int as count from platform.outbox_events
        where store_id = $1 and type = 'theme.published'`,
      [merchant.storeUuid],
    );
    expect(
      Number(eventsAfter[0]?.count) - Number(eventsBefore[0]?.count),
      'one event per publish that happened',
    ).toBe(successes);

    // Back to the theme published before, and the drafts gone.
    expect(await publishInUnit(instanceUuid(before.id))).toBe('ok');
    for (const draft of drafts) await remove(draft);
  });

  it('publishes a working copy once, however many publish it at once', async () => {
    const theme = await published();
    const settings = await harness.call('GET', path(`/${theme.id}/settings`), {
      cookie: merchant.cookie,
    });
    const changed = await harness.call('PUT', path(`/${theme.id}/settings`), {
      cookie: merchant.cookie,
      headers: ifMatch(settings.body.version),
      body: { settings: { colorText: '#123456' } },
    });
    expect(changed.status, changed.text).toBe(200);

    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => publishInUnit(instanceUuid(theme.id))),
    );

    expect(outcomes.filter((code) => code === 'ok')).toHaveLength(1);
    expect(outcomes.filter((code) => code === 'conflict')).toHaveLength(7);
    expect(
      await rows(`select role, settings from tenant.theme_instances where store_id = $1`, [
        merchant.storeUuid,
      ]),
    ).toEqual([{ role: 'published', settings: { colorText: '#123456' } }]);
  });
});

describe('the editing lifecycle (P5-WP4)', () => {
  const admin = (method: string, suffix: string, body?: unknown, cookie = merchant.cookie) =>
    harness.call(method, path(suffix), { cookie, ...(body === undefined ? {} : { body }) });

  async function setSettings(theme: string, settings: object): Promise<number> {
    const current = await admin('GET', `/${theme}/settings`);
    const changed = await harness.call('PUT', path(`/${theme}/settings`), {
      cookie: merchant.cookie,
      headers: ifMatch(current.body.version),
      body: { settings },
    });
    expect(changed.status, changed.text).toBe(200);
    return Number(changed.body.version);
  }

  interface RevisionBody {
    readonly id: string;
    readonly kind: string;
    readonly createdBy: { readonly name: string } | null;
  }

  async function revisions(theme: string, query = ''): Promise<RevisionBody[]> {
    const reply = await admin('GET', `/${theme}/revisions${query}`);
    expect(reply.status, reply.text).toBe(200);
    return reply.body.data as RevisionBody[];
  }

  it('discards the working copy, and no version of it comes back', async () => {
    const { id } = await published();
    const before = await admin('GET', `/${id}/settings`);
    const templates = await admin('GET', `/${id}/templates`);
    const version = await setSettings(id, { colorText: '#222222' });

    const discarded = await admin('POST', `/${id}/discard`);
    expect(discarded.status, discarded.text).toBe(200);
    expect(discarded.body).toMatchObject({ id, hasUnpublishedChanges: false });
    const after = await admin('GET', `/${id}/settings`);
    expect(after.body.settings).toEqual(before.body.settings);
    expect(Number(after.body.version)).toBeGreaterThan(version);
    // What did not change keeps its versions, and when it was changed.
    expect((await admin('GET', `/${id}/templates`)).body).toEqual(templates.body);
    expect(await admin('POST', `/${id}/discard`)).toMatchObject({
      status: 409,
      body: { meta: { reason: 'nothing_to_discard' } },
    });
  });

  it('restores a revision, which a publish then shows (P5.4.3)', async () => {
    const { id } = await published();
    await setSettings(id, { colorText: '#333333' });
    expect((await admin('GET', `/${id}/changes`)).body).toMatchObject({
      replaces: null,
      settings: ['colorText'],
      templates: [],
      problems: [],
    });
    expect((await admin('POST', `/${id}/publish`)).status).toBe(200);
    await setSettings(id, { colorText: '#444444' });
    expect((await admin('POST', `/${id}/publish`)).status).toBe(200);

    const [newest, previous] = await revisions(id);
    expect(newest?.kind).toBe('publish');
    expect(newest?.createdBy?.name).toMatch(/./);
    const [first] = await revisions(id, '?limit=1');
    expect(first?.id).toBe(newest?.id);

    await setSettings(id, { colorText: '#555555' });
    const restored = await admin('POST', `/${id}/revisions/${String(previous?.id)}/restore`);
    expect(restored.status, restored.text).toBe(200);
    expect((await admin('GET', `/${id}/settings`)).body.settings).toEqual({
      colorText: '#333333',
    });
    expect((await revisions(id))[0]?.kind).toBe('autosave');
    expect((await admin('POST', `/${id}/publish`)).status).toBe(200);
    expect(
      await rows(`select settings from tenant.theme_instances where store_id = $1`, [
        merchant.storeUuid,
      ]),
    ).toEqual([{ settings: { colorText: '#333333' } }]);
  });

  it('duplicates a theme, with its unpublished changes', async () => {
    const { id } = await published();
    await setSettings(id, { colorText: '#666666' });
    const copied = await admin('POST', `/${id}/duplicate`, { name: 'Copy of Base' });
    expect(copied.status, copied.text).toBe(201);
    const copy = copied.body as unknown as ThemeBody;
    expect(copy).toMatchObject({ name: 'Copy of Base', role: 'draft', version: 1 });
    expect((await admin('GET', `/${copy.id}/settings`)).body.settings).toEqual({
      colorText: '#666666',
    });
    expect((await admin('GET', `/${copy.id}/changes`)).body.replaces).toMatchObject({ id });
    expect(await revisions(copy.id)).toEqual([]);
    await remove(copy);
    expect((await admin('POST', `/${id}/discard`)).status).toBe(200);
  });

  it('moves a theme to its next major as a draft, and publishes it (THM-015)', async () => {
    const themeId = await shipUpdatableTheme(harness.api);
    const installed = await admin('POST', '', { themeId, major: 1, name: 'Shop' });
    expect(installed.status, installed.text).toBe(201);
    const old = installed.body as unknown as ThemeBody;
    expect(installed.body.update).toEqual({ major: 2, version: '2.0.0' });
    await setSettings(old.id, { colorAccent: '#00ff00' });

    const updated = await admin('POST', `/${old.id}/update`, { name: 'Shop 2' });
    expect(updated.status, updated.text).toBe(201);
    expect(updated.body).toMatchObject({ role: 'draft', themeVersion: '2.0.0', update: null });
    const draft = updated.body as unknown as ThemeBody;
    expect((await admin('GET', `/${draft.id}/settings`)).body.settings).toEqual({
      colorBrand: '#00ff00',
    });
    expect((await admin('GET', `/${old.id}/settings`)).body.settings).toEqual({
      colorAccent: '#00ff00',
    });

    const before = await published();
    expect((await admin('POST', `/${draft.id}/publish`)).status).toBe(200);
    expect(await published()).toMatchObject({ id: draft.id });
    expect((await admin('POST', `/${before.id}/publish`)).status).toBe(200);
    await remove(old);
    await remove(draft);

    const newest = await admin('POST', `/${before.id}/update`, { name: 'Shop 3' });
    expect(newest.status).toBe(409);
    expect(newest.body).toMatchObject({ meta: { reason: 'no_theme_update' } });
  });

  it('keeps discards, restores, edits and publishes at once from waiting for each other', async () => {
    const theme = await published();
    const id = instanceUuid(theme.id);
    const inUnit = (work: () => Promise<{ readonly ok: boolean }>) =>
      units.run(
        { storeId: merchant.storeUuid, actor: { kind: 'system', task: 'themes-lifecycle-test' } },
        work,
      );
    const oldest = (await revisions(theme.id)).at(-1);
    const decoded = decodeTypeId(ID_PREFIXES.themeRevision, oldest?.id ?? '');
    if (!decoded.ok) throw new Error('No revision');
    const edit = async (index: number) => {
      const current = await useCases.settings(id);
      if (!current.ok) return current;
      const colorText = `#${String(100_000 + index)}`;
      return useCases.replaceSettings(id, current.value.version, { colorText });
    };
    const work = [
      edit,
      () => useCases.restore(id, decoded.value, { type: 'system' }),
      edit,
      () => useCases.discard(id),
      edit,
      () => useCases.publish(id, { type: 'system' }),
    ];
    // Any of them may be refused; none may fail, as one of a deadlock would.
    const outcomes = await Promise.all(
      Array.from({ length: 36 }, (_, index) =>
        inUnit(() => (work[index % work.length] ?? edit)(index)),
      ),
    );
    expect(outcomes.some(({ ok }) => ok)).toBe(true);
    expect(await publishedRows()).toHaveLength(1);
    expect(
      Number(
        (
          await rows(
            `select count(*)::int as count from tenant.theme_instances
              where store_id = $1 and working_copy_of is not null`,
            [merchant.storeUuid],
          )
        )[0]?.count,
      ),
    ).toBeLessThanOrEqual(1);
  });

  it('keeps styles and locks, and refuses a style that is not one (ADR-031)', async () => {
    const theme = await install('Styled');
    const path = `/${theme.id}/templates/index`;
    const read = await admin('GET', path);
    const styled = (style: unknown) => ({
      schemaVersion: 1,
      sections: { text: { type: 'rich-text', locked: true, style } },
      order: ['text'],
    });
    const put = (style: unknown) =>
      harness.call('PUT', `/admin/v1/stores/${merchant.storeId}/themes${path}`, {
        cookie: merchant.cookie,
        headers: ifMatch(read.body.version),
        body: { document: styled(style) },
      });
    const refused = await put({ base: { color: 'red;}' }, css: '}' });
    expect(refused.status, refused.text).toBe(422);
    expect(refused.text).toContain('style.base.color');
    const style = { base: { color: 'theme:colorAccent' }, mobile: { hidden: true } };
    const kept = await put(style);
    expect(kept.status, kept.text).toBe(200);
    expect(kept.body.document).toEqual(styled(style));
    await remove(theme);
  });

  it('saves a version under a name, and sections to be used again (P5-WP11)', async () => {
    const { id } = await published();
    const saved = await admin('POST', `/${id}/revisions`, { label: 'Before the sale' });
    expect(saved.status, saved.text).toBe(201);
    const listed = await admin('GET', `/${id}/revisions`);
    expect((listed.body.data as unknown[])[0]).toEqual(saved.body);

    const path = `/admin/v1/stores/${merchant.storeId}/saved-sections`;
    const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', rest = '', body?: object) =>
      harness.call(method, `${path}${rest}`, {
        cookie: merchant.cookie,
        ...(body === undefined ? {} : { body }),
      });
    const sections = [{ type: 'rich-text', style: { base: { gap: '4px' } } }];
    const made = await call('POST', '', { name: 'Promise', themeSlug: 'base', sections });
    expect(made.status, made.text).toBe(201);
    expect(made.body).toMatchObject({ name: 'Promise', themeSlug: 'base', sections });
    const again = await call('POST', '', { name: 'PROMISE', themeSlug: 'base', sections });
    expect(again.status).toBe(409);
    const one = `/${String(made.body.id)}`;
    expect((await call('PATCH', one, { name: 'Our promise' })).body.name).toBe('Our promise');
    expect((await call('GET')).body.data).toHaveLength(1);
    expect((await call('DELETE', one)).status).toBe(204);
    expect((await call('DELETE', one)).status).toBe(404);
  });

  it('names who else has a theme open in the editor (P5.4.6)', async () => {
    const { id } = await published();
    const colleague = await harness.staff(merchant, 'admin');
    const alone = await admin('POST', `/${id}/presence`);
    expect(alone.status, alone.text).toBe(200);
    expect(alone.body).toEqual({ others: [] });
    const joined = await admin('POST', `/${id}/presence`, undefined, colleague.cookie);
    expect(joined.body.others).toHaveLength(1);
    expect((await admin('POST', `/${id}/presence`)).body.others).toHaveLength(1);
    const unknown = `thi_${'0'.repeat(26)}`;
    expect((await admin('POST', `/${unknown}/presence`)).status).toBe(404);
  });
});

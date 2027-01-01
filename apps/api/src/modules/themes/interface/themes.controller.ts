// Themes in the Admin API (API design §10.2; storefront §12.4; THM-001 to THM-003, THM-014). The
// tenant interceptor admits the caller to the store, checks `themes:read`, `themes:write` or
// `themes:publish`, and opens the store's unit of work, in which a publish commits whole or not at
// all (P1.3.1, P1.4.2).
import { Controller, Inject } from '@nestjs/common';
import {
  announceThemePresence,
  createPreviewLink,
  createThemePreviewSession,
  createThemeRevision,
  createThemeTemplate,
  deleteTheme,
  deleteThemeTemplate,
  discardThemeChanges,
  duplicateTheme,
  getTheme,
  getThemeCatalog,
  getThemeChanges,
  getThemeManifest,
  getThemeSettings,
  getThemeTemplate,
  installTheme,
  listPreviewLinks,
  listThemeRevisions,
  listPublicThemes,
  listThemes,
  listThemeTemplates,
  patchThemeSettings,
  patchThemeTemplate,
  prepareThemeUpdate,
  publishTheme,
  restoreThemeRevision,
  revokePreviewLink,
  type RouteInput,
  type RouteReplyBody,
  updateTheme,
  updateThemeSettings,
  updateThemeTemplate,
} from '@sb/contracts';
import {
  decodeTypeId,
  encodeTypeId,
  ID_PREFIXES,
  invariant,
  type JsonPatch,
  notFoundError,
  type Uuid,
} from '@sb/core';
import { z } from 'zod';

import { presetSlug } from '@sb/theme-sdk/document';
import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { UnitOfWork } from '../../../runtime/database/unit-of-work.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { IdentityAccounts } from '../../identity/index.ts';
import { PreviewLinks } from '../application/preview-links.ts';
import type {
  CatalogEntry,
  PreviewLinkRecord,
  RevisionRecord,
  TemplateRecord,
  ThemeActor,
  ThemePresence,
} from '../application/ports.ts';
import {
  editorLocale,
  type InstanceView,
  type SettingsView,
  type ThemeUseCases,
} from '../application/themes.ts';
import type { PreviewSessions } from '../application/preview-sessions.ts';
import { PREVIEW_SESSIONS, THEME_PRESENCE_STORE, THEME_USE_CASES } from '../themes.tokens.ts';

type InstanceBody = RouteReplyBody<typeof getTheme, 200>;
type CatalogThemeBody = RouteReplyBody<typeof getThemeCatalog, 200>['data'][number];
type TemplateBody = RouteReplyBody<typeof getThemeTemplate, 200>;

const LIBRARY_SORT = 'createdAt:asc';
const HISTORY_SORT = 'createdAt:desc';
const CREATED_POSITION = z.tuple([z.iso.datetime(), z.uuid()]);

const NAMES = Object.freeze({
  theme: 'Theme',
  themeInstance: 'Theme',
  themeRevision: 'Revision',
  previewLink: 'Preview link',
});

/** The UUID of a TypeID the contract has checked; one of another kind is not found. */
function uuidOf(entity: keyof typeof NAMES, id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError(NAMES[entity]));
  return decoded.value;
}

function actorOf(store: StoreContext): ThemeActor {
  return store.actor.kind === 'user'
    ? { type: 'user', id: store.actor.userId }
    : { type: 'system' };
}

/** The text at a dotted path of a theme's catalog; the path itself without one. */
function textAt(messages: Readonly<Record<string, unknown>>, path: string): string {
  let node: unknown = messages;
  for (const part of path.split('.')) {
    node =
      typeof node === 'object' && node !== null ? (node as Record<string, unknown>)[part] : null;
  }
  return typeof node === 'string' ? node : path;
}

/** The colors of each look, from its own settings and the theme's defaults. */
function stylesBody(
  { manifest }: CatalogEntry['majors'][number],
  text: (path: string) => string,
): CatalogThemeBody['styles'] {
  const colors = Object.entries(manifest.settings).filter(([, { kind }]) => kind === 'color');
  return manifest.stylePresets.map(({ name, settings }) => ({
    slug: presetSlug(name),
    name: text(name),
    colors: colors.flatMap(([key, descriptor]) => {
      const color = settings[key] ?? ('default' in descriptor ? descriptor.default : undefined);
      return typeof color === 'string' ? [color] : [];
    }),
  }));
}

function revisionBody(
  { id, kind, label, createdBy, createdAt }: RevisionRecord,
  names: ReadonlyMap<string, { readonly name: string | null }>,
): RouteReplyBody<typeof createThemeRevision, 201> {
  return {
    id: encodeTypeId(ID_PREFIXES.themeRevision, id),
    kind,
    label,
    createdBy: createdBy === null ? null : { name: names.get(createdBy)?.name ?? null },
    createdAt: createdAt.toISOString(),
  };
}

function catalogThemeBody(theme: CatalogEntry, locale: string | null): CatalogThemeBody {
  const latest = theme.majors.at(-1);
  invariant(latest !== undefined, `Theme ${theme.slug} has no version`);
  const { locales, defaultLocale } = latest;
  const messages = locales[editorLocale(Object.keys(locales), defaultLocale, locale)] ?? {};
  const text = (path: string) => textAt(messages, path);
  return {
    id: encodeTypeId(ID_PREFIXES.theme, theme.id),
    slug: theme.slug,
    name: theme.name,
    author: theme.author,
    versions: theme.majors.map(({ major, version }) => ({ major, version })),
    description: text('theme.description'),
    styles: stylesBody(latest, text),
  };
}

function instanceBody({ instance, theme, current, update }: InstanceView): InstanceBody {
  return {
    id: encodeTypeId(ID_PREFIXES.themeInstance, instance.id),
    theme: { id: encodeTypeId(ID_PREFIXES.theme, theme.id), slug: theme.slug, name: theme.name },
    major: instance.major,
    themeVersion: current.version,
    name: instance.name,
    role: instance.role,
    update: update === null ? null : { major: update.major, version: update.version },
    hasUnpublishedChanges: instance.hasWorkingCopy,
    version: instance.version,
    createdAt: instance.createdAt.toISOString(),
    updatedAt: instance.updatedAt.toISOString(),
  };
}

function settingsBody(view: SettingsView): RouteReplyBody<typeof getThemeSettings, 200> {
  return { settings: { ...view.settings }, version: view.version };
}

function templateBody(template: TemplateRecord): TemplateBody {
  return {
    key: template.key,
    document: { ...template.document },
    version: template.version,
    updatedAt: template.updatedAt.toISOString(),
  };
}

function linkBody(
  link: PreviewLinkRecord,
): RouteReplyBody<typeof listPreviewLinks, 200>['data'][0] {
  return {
    id: encodeTypeId(ID_PREFIXES.previewLink, link.id),
    createdAt: link.createdAt.toISOString(),
    expiresAt: link.expiresAt.toISOString(),
  };
}

/** The members of the patched object that a patch names, for the audit log. */
function touched(patch: JsonPatch): string {
  const names = patch.flatMap(({ path }) => path.split('/').slice(1, 2));
  return [...new Set(names)].sort().join(',');
}

@Controller()
export class ThemesController {
  readonly #useCases: ThemeUseCases;
  readonly #previews: PreviewSessions;
  readonly #links: PreviewLinks;
  readonly #presence: ThemePresence;
  readonly #accounts: IdentityAccounts;
  readonly #units: UnitOfWork;

  constructor(
    @Inject(THEME_USE_CASES) useCases: ThemeUseCases,
    @Inject(PREVIEW_SESSIONS) previews: PreviewSessions,
    @Inject(PreviewLinks) links: PreviewLinks,
    @Inject(THEME_PRESENCE_STORE) presence: ThemePresence,
    @Inject(IdentityAccounts) accounts: IdentityAccounts,
    @Inject(UnitOfWork) units: UnitOfWork,
  ) {
    this.#useCases = useCases;
    this.#previews = previews;
    this.#links = links;
    this.#presence = presence;
    this.#accounts = accounts;
    this.#units = units;
  }

  /** For everybody, on the platform's site (P7.9.1). */
  @Endpoint(listPublicThemes)
  async listPublicThemes(
    @ContractInput() { query }: RouteInput<typeof listPublicThemes>,
  ): Promise<RouteReplyBody<typeof listPublicThemes, 200>> {
    const themes = await this.#useCases.catalog();
    return {
      data: themes.map((theme) => {
        const { description, name, slug, styles } = catalogThemeBody(theme, query.locale ?? null);
        return {
          slug,
          name,
          description,
          styles: styles.map(({ colors, slug: style }) => ({ slug: style, colors })),
        };
      }),
    };
  }

  @Endpoint(getThemeCatalog)
  async getThemeCatalog(
    @ContractInput() { query }: RouteInput<typeof getThemeCatalog>,
  ): Promise<RouteReplyBody<typeof getThemeCatalog, 200>> {
    const themes = await this.#useCases.catalog();
    return { data: themes.map((theme) => catalogThemeBody(theme, query.locale ?? null)) };
  }

  @Endpoint(listThemes)
  async listThemes(
    @ContractInput() { query }: RouteInput<typeof listThemes>,
  ): Promise<RouteReplyBody<typeof listThemes, 200>> {
    const after = orProblem(decodeCursor(query.cursor, LIBRARY_SORT, CREATED_POSITION));
    const views = await this.#useCases.list(
      // Verified boundary: the cursor's schema checked that the identifier is a UUID.
      after === null ? null : { createdAt: new Date(after[0]), id: after[1] as Uuid },
      query.limit + 1,
    );
    const listed = pageOf(views, query.limit, LIBRARY_SORT, ({ instance }) => [
      instance.createdAt.toISOString(),
      instance.id,
    ]);
    return { data: listed.data.map(instanceBody), page: listed.page };
  }

  @Endpoint(installTheme)
  async installTheme(
    @ContractInput() { body }: RouteInput<typeof installTheme>,
    @CurrentStore() store: StoreContext,
  ): Promise<InstanceBody> {
    const view = orProblem(
      await this.#useCases.install(store.storeId, {
        themeId: uuidOf('theme', body.themeId),
        ...(body.major === undefined ? {} : { major: body.major }),
        ...(body.name === undefined ? {} : { name: body.name }),
      }),
    );
    noteAudit({ theme: view.theme.slug, major: view.instance.major, name: view.instance.name });
    return instanceBody(view);
  }

  @Endpoint(getTheme)
  async getTheme(@ContractInput() { params }: RouteInput<typeof getTheme>): Promise<InstanceBody> {
    return instanceBody(
      orProblem(await this.#useCases.get(uuidOf('themeInstance', params.themeId))),
    );
  }

  @Endpoint(updateTheme)
  async updateTheme(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateTheme>,
  ): Promise<InstanceBody> {
    const outcome = orProblem(
      await this.#useCases.rename(
        uuidOf('themeInstance', params.themeId),
        expectedVersion,
        body.name,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(instanceBody(outcome.current));
    noteAudit({ name: outcome.value.instance.name });
    return instanceBody(outcome.value);
  }

  @Endpoint(deleteTheme)
  async deleteTheme(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteTheme>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.remove(uuidOf('themeInstance', params.themeId), expectedVersion),
    );
    if (outcome.kind === 'conflict') versionConflict(instanceBody(outcome.current));
  }

  @Endpoint(getThemeManifest)
  async getThemeManifest(
    @ContractInput() { params, query }: RouteInput<typeof getThemeManifest>,
  ): Promise<RouteReplyBody<typeof getThemeManifest, 200>> {
    const view = orProblem(
      await this.#useCases.manifest(uuidOf('themeInstance', params.themeId), query.locale ?? null),
    );
    return {
      // Verified boundary: a manifest is JSON, made by the SDK and recorded as such.
      manifest: { ...(view.manifest as unknown as Record<string, unknown>) },
      locale: view.locale,
      messages: { ...view.messages },
    };
  }

  @Endpoint(getThemeSettings)
  async getThemeSettings(
    @ContractInput() { params }: RouteInput<typeof getThemeSettings>,
  ): Promise<RouteReplyBody<typeof getThemeSettings, 200>> {
    return settingsBody(
      orProblem(await this.#useCases.settings(uuidOf('themeInstance', params.themeId))),
    );
  }

  @Endpoint(updateThemeSettings)
  async updateThemeSettings(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateThemeSettings>,
  ): Promise<RouteReplyBody<typeof updateThemeSettings, 200>> {
    const outcome = orProblem(
      await this.#useCases.replaceSettings(
        uuidOf('themeInstance', params.themeId),
        expectedVersion,
        body.settings,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(settingsBody(outcome.current));
    noteAudit({ settings: Object.keys(body.settings).sort().join(',') });
    return settingsBody(outcome.value);
  }

  @Endpoint(patchThemeSettings)
  async patchThemeSettings(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof patchThemeSettings>,
  ): Promise<RouteReplyBody<typeof patchThemeSettings, 200>> {
    const outcome = orProblem(
      await this.#useCases.patchSettings(
        uuidOf('themeInstance', params.themeId),
        expectedVersion,
        body.patch,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(settingsBody(outcome.current));
    noteAudit({ settings: touched(body.patch) });
    return settingsBody(outcome.value);
  }

  @Endpoint(listThemeTemplates)
  async listThemeTemplates(
    @ContractInput() { params }: RouteInput<typeof listThemeTemplates>,
  ): Promise<RouteReplyBody<typeof listThemeTemplates, 200>> {
    const templates = orProblem(
      await this.#useCases.templates(uuidOf('themeInstance', params.themeId)),
    );
    return {
      data: templates.map(({ key, version, updatedAt }) => ({
        key,
        version,
        updatedAt: updatedAt.toISOString(),
      })),
    };
  }

  @Endpoint(getThemeTemplate)
  async getThemeTemplate(
    @ContractInput() { params }: RouteInput<typeof getThemeTemplate>,
  ): Promise<TemplateBody> {
    return templateBody(
      orProblem(await this.#useCases.template(uuidOf('themeInstance', params.themeId), params.key)),
    );
  }

  @Endpoint(createThemeTemplate)
  async createThemeTemplate(
    @ContractInput() { params, body }: RouteInput<typeof createThemeTemplate>,
  ): Promise<TemplateBody> {
    const template = orProblem(
      await this.#useCases.createTemplate(uuidOf('themeInstance', params.themeId), body),
    );
    noteAudit({ template: template.key });
    return templateBody(template);
  }

  @Endpoint(deleteThemeTemplate)
  async deleteThemeTemplate(
    @ContractInput() { params, expectedVersion }: RouteInput<typeof deleteThemeTemplate>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.deleteTemplate(
        uuidOf('themeInstance', params.themeId),
        params.key,
        expectedVersion,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(templateBody(outcome.current));
    noteAudit({ template: params.key });
  }

  @Endpoint(updateThemeTemplate)
  async updateThemeTemplate(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateThemeTemplate>,
  ): Promise<TemplateBody> {
    const outcome = orProblem(
      await this.#useCases.replaceTemplate(
        uuidOf('themeInstance', params.themeId),
        params.key,
        expectedVersion,
        body.document,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(templateBody(outcome.current));
    noteAudit({ template: params.key });
    return templateBody(outcome.value);
  }

  @Endpoint(patchThemeTemplate)
  async patchThemeTemplate(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof patchThemeTemplate>,
  ): Promise<TemplateBody> {
    const outcome = orProblem(
      await this.#useCases.patchTemplate(
        uuidOf('themeInstance', params.themeId),
        params.key,
        expectedVersion,
        body.patch,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(templateBody(outcome.current));
    noteAudit({ template: params.key });
    return templateBody(outcome.value);
  }

  @Endpoint(createThemePreviewSession)
  async createThemePreviewSession(
    @ContractInput() { params }: RouteInput<typeof createThemePreviewSession>,
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof createThemePreviewSession, 200>> {
    invariant(store.actor.kind === 'user', 'Staff members call the Admin API');
    const { token, expiresAt } = orProblem(
      await this.#previews.create(uuidOf('themeInstance', params.themeId), {
        storeId: store.storeId,
        userId: store.actor.userId,
      }),
    );
    return { token, expiresAt: expiresAt.toISOString() };
  }

  @Endpoint(publishTheme)
  async publishTheme(
    @ContractInput() { params }: RouteInput<typeof publishTheme>,
    @CurrentStore() store: StoreContext,
  ): Promise<InstanceBody> {
    const view = orProblem(
      await this.#useCases.publish(uuidOf('themeInstance', params.themeId), actorOf(store)),
    );
    noteAudit({ name: view.instance.name, theme: view.theme.slug });
    return instanceBody(view);
  }

  @Endpoint(getThemeChanges)
  async getThemeChanges(
    @ContractInput() { params }: RouteInput<typeof getThemeChanges>,
  ): Promise<RouteReplyBody<typeof getThemeChanges, 200>> {
    const { replaces, settings, templates, problems } = orProblem(
      await this.#useCases.changes(uuidOf('themeInstance', params.themeId)),
    );
    return {
      replaces:
        replaces === null
          ? null
          : { id: encodeTypeId(ID_PREFIXES.themeInstance, replaces.id), name: replaces.name },
      settings: [...settings],
      templates: templates.map(({ key, added, removed, changed, reordered }) => ({
        key,
        added: [...added],
        removed: [...removed],
        changed: [...changed],
        reordered,
      })),
      problems: problems.map(({ path, code, message }) => ({ path, code, message })),
    };
  }

  @Endpoint(discardThemeChanges)
  async discardThemeChanges(
    @ContractInput() { params }: RouteInput<typeof discardThemeChanges>,
  ): Promise<InstanceBody> {
    const view = orProblem(await this.#useCases.discard(uuidOf('themeInstance', params.themeId)));
    noteAudit({ name: view.instance.name });
    return instanceBody(view);
  }

  @Endpoint(duplicateTheme)
  async duplicateTheme(
    @ContractInput() { params, body }: RouteInput<typeof duplicateTheme>,
    @CurrentStore() store: StoreContext,
  ): Promise<InstanceBody> {
    const view = orProblem(
      await this.#useCases.duplicate(
        store.storeId,
        uuidOf('themeInstance', params.themeId),
        body.name,
      ),
    );
    const copy = instanceBody(view);
    noteAudit({ name: view.instance.name, copy: copy.id });
    return copy;
  }

  @Endpoint(prepareThemeUpdate)
  async prepareThemeUpdate(
    @ContractInput() { params, body }: RouteInput<typeof prepareThemeUpdate>,
    @CurrentStore() store: StoreContext,
  ): Promise<InstanceBody> {
    const view = orProblem(
      await this.#useCases.prepareUpdate(
        store.storeId,
        uuidOf('themeInstance', params.themeId),
        body.name,
      ),
    );
    const draft = instanceBody(view);
    noteAudit({ name: view.instance.name, draft: draft.id, version: draft.themeVersion });
    return draft;
  }

  @Endpoint(listThemeRevisions)
  async listThemeRevisions(
    @ContractInput() { params, query }: RouteInput<typeof listThemeRevisions>,
  ): Promise<RouteReplyBody<typeof listThemeRevisions, 200>> {
    const after = orProblem(decodeCursor(query.cursor, HISTORY_SORT, CREATED_POSITION));
    const revisions = orProblem(
      await this.#useCases.revisions(
        uuidOf('themeInstance', params.themeId),
        // Verified boundary: the cursor's schema checked that the identifier is a UUID.
        after === null ? null : { createdAt: new Date(after[0]), id: after[1] as Uuid },
        query.limit + 1,
      ),
    );
    const listed = pageOf(revisions, query.limit, HISTORY_SORT, ({ createdAt, id }) => [
      createdAt.toISOString(),
      id,
    ]);
    const staff = listed.data.flatMap(({ createdBy }) => (createdBy === null ? [] : [createdBy]));
    const names = await this.#accounts.byIds([...new Set(staff)]);
    return {
      data: listed.data.map((revision) => revisionBody(revision, names)),
      page: listed.page,
    };
  }

  @Endpoint(createThemeRevision)
  async createThemeRevision(
    @ContractInput() { params, body }: RouteInput<typeof createThemeRevision>,
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof createThemeRevision, 201>> {
    const revision = orProblem(
      await this.#useCases.saveVersion(
        uuidOf('themeInstance', params.themeId),
        body.label,
        actorOf(store),
      ),
    );
    noteAudit({ name: body.label });
    const { createdBy } = revision;
    return revisionBody(
      revision,
      await this.#accounts.byIds(createdBy === null ? [] : [createdBy]),
    );
  }

  @Endpoint(restoreThemeRevision)
  async restoreThemeRevision(
    @ContractInput() { params }: RouteInput<typeof restoreThemeRevision>,
    @CurrentStore() store: StoreContext,
  ): Promise<InstanceBody> {
    const view = orProblem(
      await this.#useCases.restore(
        uuidOf('themeInstance', params.themeId),
        uuidOf('themeRevision', params.revisionId),
        actorOf(store),
      ),
    );
    noteAudit({ name: view.instance.name, revision: params.revisionId });
    return instanceBody(view);
  }

  @Endpoint(listPreviewLinks)
  async listPreviewLinks(
    @ContractInput() { params }: RouteInput<typeof listPreviewLinks>,
  ): Promise<RouteReplyBody<typeof listPreviewLinks, 200>> {
    const links = orProblem(await this.#links.list(uuidOf('themeInstance', params.themeId)));
    return { data: links.map(linkBody) };
  }

  @Endpoint(createPreviewLink)
  async createPreviewLink(
    @ContractInput() { params, body }: RouteInput<typeof createPreviewLink>,
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof createPreviewLink, 201>> {
    const { link, token } = orProblem(
      await this.#links.create(uuidOf('themeInstance', params.themeId), {
        days: body.expiresInDays,
        userId: store.actor.kind === 'user' ? store.actor.userId : null,
      }),
    );
    const made = linkBody(link);
    noteAudit({ link: made.id, expiresAt: made.expiresAt });
    return { link: made, token };
  }

  @Endpoint(revokePreviewLink)
  async revokePreviewLink(
    @ContractInput() { params }: RouteInput<typeof revokePreviewLink>,
  ): Promise<void> {
    orProblem(
      await this.#links.revoke(
        uuidOf('themeInstance', params.themeId),
        uuidOf('previewLink', params.linkId),
      ),
    );
    noteAudit({ link: params.linkId });
  }

  @Endpoint(announceThemePresence, { opensUnits: true })
  async announceThemePresence(
    @ContractInput() { params }: RouteInput<typeof announceThemePresence>,
    @CurrentStore() store: StoreContext,
  ): Promise<RouteReplyBody<typeof announceThemePresence, 200>> {
    invariant(store.actor.kind === 'user', 'Staff members call the Admin API');
    const themeId = uuidOf('themeInstance', params.themeId);
    // The unit is over before Valkey is asked.
    orProblem(await this.#units.run(store, () => this.#useCases.get(themeId)));
    // A visit of platform staff is in the audit log, not among the store's own people.
    if (store.actor.isSupport === true) return { others: [] };
    const others = await this.#presence.announce(store.storeId, themeId, store.actor.userId);
    const accounts = await this.#accounts.byIds(others);
    return {
      others: others.flatMap((id) => {
        const account = accounts.get(id);
        return account === undefined ? [] : [{ name: account.name }];
      }),
    };
  }
}

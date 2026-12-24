// Themes in the Admin API (API design §10.2; storefront §12.4; THM-001 to THM-003, THM-014). The
// tenant interceptor admits the caller to the store, checks `themes:read`, `themes:write` or
// `themes:publish`, and opens the store's unit of work, in which a publish commits whole or not at
// all (P1.3.1, P1.4.2).
import { Controller, Inject } from '@nestjs/common';
import {
  createThemePreviewSession,
  deleteTheme,
  getTheme,
  getThemeCatalog,
  getThemeManifest,
  getThemeSettings,
  getThemeTemplate,
  installTheme,
  listThemes,
  listThemeTemplates,
  patchThemeSettings,
  patchThemeTemplate,
  publishTheme,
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

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { CatalogEntry, TemplateRecord, ThemeActor } from '../application/ports.ts';
import type { InstanceView, SettingsView, ThemeUseCases } from '../application/themes.ts';
import type { PreviewSessions } from '../application/preview-sessions.ts';
import { PREVIEW_SESSIONS, THEME_USE_CASES } from '../themes.tokens.ts';

type InstanceBody = RouteReplyBody<typeof getTheme, 200>;
type CatalogThemeBody = RouteReplyBody<typeof getThemeCatalog, 200>['data'][number];
type TemplateBody = RouteReplyBody<typeof getThemeTemplate, 200>;

const LIBRARY_SORT = 'createdAt:asc';
const CREATED_POSITION = z.tuple([z.iso.datetime(), z.uuid()]);

/** The UUID of a TypeID the contract has checked; one of another kind is not found. */
function uuidOf(entity: 'theme' | 'themeInstance', id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES[entity], id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Theme'));
  return decoded.value;
}

function actorOf(store: StoreContext): ThemeActor {
  return store.actor.kind === 'user'
    ? { type: 'user', id: store.actor.userId }
    : { type: 'system' };
}

function catalogThemeBody(theme: CatalogEntry): CatalogThemeBody {
  return {
    id: encodeTypeId(ID_PREFIXES.theme, theme.id),
    slug: theme.slug,
    name: theme.name,
    author: theme.author,
    versions: theme.majors.map(({ major, version }) => ({ major, version })),
  };
}

function instanceBody({ instance, theme, current }: InstanceView): InstanceBody {
  return {
    id: encodeTypeId(ID_PREFIXES.themeInstance, instance.id),
    theme: { id: encodeTypeId(ID_PREFIXES.theme, theme.id), slug: theme.slug, name: theme.name },
    major: instance.major,
    themeVersion: current.version,
    name: instance.name,
    role: instance.role,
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

/** The members of the patched object that a patch names, for the audit log. */
function touched(patch: JsonPatch): string {
  const names = patch.flatMap(({ path }) => path.split('/').slice(1, 2));
  return [...new Set(names)].sort().join(',');
}

@Controller()
export class ThemesController {
  readonly #useCases: ThemeUseCases;
  readonly #previews: PreviewSessions;

  constructor(
    @Inject(THEME_USE_CASES) useCases: ThemeUseCases,
    @Inject(PREVIEW_SESSIONS) previews: PreviewSessions,
  ) {
    this.#useCases = useCases;
    this.#previews = previews;
  }

  @Endpoint(getThemeCatalog)
  async getThemeCatalog(): Promise<RouteReplyBody<typeof getThemeCatalog, 200>> {
    return { data: (await this.#useCases.catalog()).map(catalogThemeBody) };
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
}

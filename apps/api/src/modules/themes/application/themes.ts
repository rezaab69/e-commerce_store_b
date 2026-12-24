// The themes module's use cases (storefront §5, §12.4; THM-001 to THM-003, THM-014). They run in
// the store's unit of work. Every write of settings or a template is validated against the theme's
// manifest and has its rich text sanitized. The published instance is never written directly: its
// changes go to its working copy, created on the first change with the published state and its
// versions, so that the `ETag` a client read stays valid. Publishing takes the store's published
// row first (`lockPublished`), so publishes of a store happen one after another, and an edit takes
// its instance for share, so a publish waits for the edits in flight and they for it.
import {
  type AppError,
  appError,
  applyPatch,
  err,
  invariant,
  type JsonPatch,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import {
  type TemplateDocument,
  type ThemeManifest,
  validateTemplate,
  validateThemeSettings,
} from '@sb/theme-sdk/document';

import { fieldIssuesOf, sanitizeSettings, sanitizeTemplate } from './documents.ts';
import type {
  CatalogEntry,
  CatalogMajor,
  CreatedPosition,
  InstanceRecord,
  JsonObject,
  LibraryInstance,
  TemplateRecord,
  ThemeActor,
  ThemesDependencies,
} from './ports.ts';

/** The theme every new store starts with (P3.2.3). */
const DEFAULT_THEME_SLUG = 'base';

/** An instance with its theme, and the version of the theme it renders with. */
export interface InstanceView {
  readonly instance: LibraryInstance;
  readonly theme: CatalogEntry;
  readonly current: CatalogMajor;
}

/** What an editor needs to show a form for every setting: the schemas, and their text. */
export interface ManifestView {
  readonly manifest: ThemeManifest;
  readonly locale: string;
  readonly messages: Readonly<Record<string, unknown>>;
}

/**
 * The language of `locales` to show for `requested`: the same tag, then its language, then the
 * theme's own.
 */
export function editorLocale(
  locales: readonly string[],
  defaultLocale: string,
  requested: string | null,
): string {
  if (requested !== null) {
    const lower = requested.toLowerCase();
    const exact = locales.find((locale) => locale.toLowerCase() === lower);
    if (exact !== undefined) return exact;
    const language = lower.split('-')[0];
    const same = locales.find((locale) => locale.toLowerCase() === language);
    if (same !== undefined) return same;
  }
  return defaultLocale;
}

export interface SettingsView {
  readonly settings: JsonObject;
  readonly version: number;
}

/** The outcome of a change at an expected version: done, or the resource as it is now. */
export type Versioned<T, C = T> =
  { readonly kind: 'done'; readonly value: T } | { readonly kind: 'conflict'; readonly current: C };

/** `document` with `patch` applied, or what is wrong with the patch at its place in the body. */
function patched(document: unknown, patch: JsonPatch): Result<unknown, AppError> {
  const result = applyPatch(document, patch);
  if (result.ok) return ok(result.value.document);
  const { index, code } = result.error;
  return err(
    validationError([
      {
        path: `patch[${String(index)}]`,
        code,
        message:
          code === 'test_failed'
            ? 'The value is not the one tested for.'
            : 'Names a place that is not there, or that cannot be written.',
      },
    ]),
  );
}

const THEME = 'Theme';
const TEMPLATE = 'Template';

const PUBLISHED_MEANWHILE = appError(
  'conflict',
  'The theme was published while you were editing it. Reload it and make your change again.',
);

const NOTHING_TO_PUBLISH = appError(
  'conflict',
  'This theme is published and has no unpublished changes.',
);

const PUBLISHED_CANNOT_BE_DELETED = appError(
  'conflict',
  'The published theme cannot be deleted. Publish another theme first.',
);

function snapshotOf(settings: JsonObject, templates: readonly TemplateRecord[]): JsonObject {
  return {
    settings,
    templates: Object.fromEntries(templates.map(({ key, document }) => [key, document])),
  };
}

type InsertDependencies = Pick<ThemesDependencies, 'clock' | 'themes'>;

async function insertInstance(
  deps: InsertDependencies,
  instance: {
    readonly id: Uuid;
    readonly theme: CatalogEntry;
    readonly major: CatalogMajor;
    readonly name: string;
    readonly role: 'published' | 'draft';
  },
): Promise<void> {
  await deps.themes().insert({
    id: instance.id,
    themeId: instance.theme.id,
    major: instance.major.major,
    name: instance.name,
    role: instance.role,
    settings: {},
    templates: Object.entries(instance.major.templates).map(([key, document]) => ({
      key,
      // Verified boundary: the catalog's default templates are documents (`checkThemePackage`).
      document: document as TemplateDocument,
    })),
    now: deps.clock.now(),
  });
}

/**
 * Installs the default theme, its newest major, as the store's published theme, unless the store
 * has a published theme already (P3.2.3), in the open unit of work: the provisioning step of a new
 * store and the backfill of existing ones (`pnpm platform themes install-default`). The plan's
 * limit does not apply: every store has a published theme. Whether it installed it.
 */
export async function provisionDefaultTheme(
  deps: Pick<ThemesDependencies, 'clock' | 'ids' | 'themes' | 'catalog'>,
): Promise<boolean> {
  if ((await deps.themes().published()) !== null) return false;
  const theme = await deps.catalog.bySlug(DEFAULT_THEME_SLUG);
  invariant(theme !== null, `The catalog has the default theme, ${DEFAULT_THEME_SLUG}`);
  const major = theme.majors.at(-1);
  invariant(major !== undefined, 'The default theme has a version');
  await insertInstance(deps, {
    id: deps.ids.next(),
    theme,
    major,
    name: theme.name,
    role: 'published',
  });
  return true;
}

export class ThemeUseCases {
  readonly #deps: ThemesDependencies;

  constructor(deps: ThemesDependencies) {
    this.#deps = deps;
  }

  /** The themes a store can install. */
  catalog(): Promise<readonly CatalogEntry[]> {
    return this.#deps.catalog.entries();
  }

  async list(after: CreatedPosition | null, limit: number): Promise<InstanceView[]> {
    const instances = await this.#deps.themes().list(after, limit);
    return Promise.all(instances.map((instance) => this.#view(instance)));
  }

  async get(id: Uuid): Promise<Result<InstanceView, AppError>> {
    const instance = await this.#find(id);
    return instance === null ? err(notFoundError(THEME)) : ok(await this.#view(instance));
  }

  /** Adds a theme of the catalog to the library as a draft, with its default templates. */
  async install(
    storeId: Uuid,
    request: { readonly themeId: Uuid; readonly major?: number; readonly name?: string },
  ): Promise<Result<InstanceView, AppError>> {
    const theme = await this.#deps.catalog.entry(request.themeId);
    if (theme === null) return err(notFoundError(THEME));
    const major =
      request.major === undefined
        ? theme.majors.at(-1)
        : theme.majors.find((candidate) => candidate.major === request.major);
    if (major === undefined) {
      return err(
        validationError([
          { path: 'major', code: 'not_an_option', message: 'Is not a major version of the theme.' },
        ]),
      );
    }
    const repository = this.#deps.themes();
    const allowed = await this.#deps.limits.allowsMore(storeId, await repository.count(), 1);
    if (!allowed.ok) return allowed;
    const id = this.#deps.ids.next();
    await this.#insert(id, theme, major, request.name ?? theme.name, 'draft');
    return this.get(id);
  }

  /** Installs the default theme in the store, unless it has a published theme: see below. */
  provisionDefault(): Promise<boolean> {
    return provisionDefaultTheme(this.#deps);
  }

  async rename(
    id: Uuid,
    expectedVersion: number,
    name: string,
  ): Promise<Result<Versioned<InstanceView>, AppError>> {
    const found = await this.#find(id);
    if (found === null) return err(notFoundError(THEME));
    const renamed = await this.#deps
      .themes()
      .rename(id, expectedVersion, name, this.#deps.clock.now());
    if (renamed === null) return this.#conflict(id);
    return this.#done(id);
  }

  async remove(
    id: Uuid,
    expectedVersion: number,
  ): Promise<Result<Versioned<void, InstanceView>, AppError>> {
    const found = await this.#find(id);
    if (found === null) return err(notFoundError(THEME));
    if (found.role === 'published') return err(PUBLISHED_CANNOT_BE_DELETED);
    if (await this.#deps.themes().deleteDraft(id, expectedVersion)) {
      return ok({ kind: 'done', value: undefined });
    }
    return this.#conflict(id);
  }

  /** The manifest of the version the instance renders with, and its text in `locale`. */
  async manifest(id: Uuid, locale: string | null): Promise<Result<ManifestView, AppError>> {
    const found = await this.#find(id);
    if (found === null) return err(notFoundError(THEME));
    const major = await this.#major(found);
    const shown = editorLocale(Object.keys(major.locales), major.defaultLocale, locale);
    return ok({ manifest: major.manifest, locale: shown, messages: major.locales[shown] ?? {} });
  }

  /** The settings to edit: the working copy's, when the instance has one. */
  async settings(id: Uuid): Promise<Result<SettingsView, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    return ok({ settings: found.target.settings, version: found.target.version });
  }

  async replaceSettings(
    id: Uuid,
    expectedVersion: number,
    settings: unknown,
  ): Promise<Result<Versioned<SettingsView>, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const { manifest } = await this.#major(found.instance);
    const valid = validateThemeSettings(settings, manifest);
    if (!valid.ok) return err(validationError(fieldIssuesOf('settings', valid.error)));
    const clean = sanitizeSettings(
      manifest.settings,
      // Verified boundary: valid settings are an object.
      settings as JsonObject,
      this.#deps.sanitize,
    );
    const target = await this.#writable(found.instance, found.target, expectedVersion);
    if (!target.ok) return target;
    if (target.value === null) {
      return ok({
        kind: 'conflict',
        current: { settings: found.target.settings, version: found.target.version },
      });
    }
    const replaced = await this.#deps
      .themes()
      .replaceSettings(target.value.id, expectedVersion, clean, this.#deps.clock.now());
    if (replaced === null) {
      const current = await this.settings(id);
      if (!current.ok) return current;
      return ok({ kind: 'conflict', current: current.value });
    }
    return ok({ kind: 'done', value: { settings: replaced.settings, version: replaced.version } });
  }

  /** Applies `patch` to the settings of `expectedVersion` (P5.1.2), checked as a whole. */
  async patchSettings(
    id: Uuid,
    expectedVersion: number,
    patch: JsonPatch,
  ): Promise<Result<Versioned<SettingsView>, AppError>> {
    const current = await this.settings(id);
    if (!current.ok) return current;
    if (current.value.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: current.value });
    }
    const settings = patched(current.value.settings, patch);
    if (!settings.ok) return settings;
    return this.replaceSettings(id, expectedVersion, settings.value);
  }

  async templates(id: Uuid): Promise<Result<TemplateRecord[], AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    return ok(await this.#deps.themes().templates(found.target.id));
  }

  async template(id: Uuid, key: string): Promise<Result<TemplateRecord, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const template = await this.#deps.themes().template(found.target.id, key);
    return template === null ? err(notFoundError(TEMPLATE)) : ok(template);
  }

  /**
   * Replaces a template of the instance with a document valid against its theme's manifest. A key
   * the instance lacks is not found: alternate templates are created with the editor (P5).
   */
  async replaceTemplate(
    id: Uuid,
    key: string,
    expectedVersion: number,
    document: unknown,
  ): Promise<Result<Versioned<TemplateRecord>, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const existing = await this.#deps.themes().template(found.target.id, key);
    if (existing === null) return err(notFoundError(TEMPLATE));
    const { manifest } = await this.#major(found.instance);
    const valid = validateTemplate(document, manifest, { key });
    if (!valid.ok) return err(validationError(fieldIssuesOf('document', valid.error)));
    const clean = sanitizeTemplate(valid.value, manifest, this.#deps.sanitize);
    const target = await this.#writable(found.instance, found.target, expectedVersion, existing);
    if (!target.ok) return target;
    if (target.value === null) return ok({ kind: 'conflict', current: existing });
    const replaced = await this.#deps
      .themes()
      .replaceTemplate(target.value.id, key, expectedVersion, clean, this.#deps.clock.now());
    if (replaced === null) {
      const current = await this.template(id, key);
      if (!current.ok) return current;
      return ok({ kind: 'conflict', current: current.value });
    }
    return ok({ kind: 'done', value: replaced });
  }

  /** Applies `patch` to the template's document of `expectedVersion` (P5.1.2). */
  async patchTemplate(
    id: Uuid,
    key: string,
    expectedVersion: number,
    patch: JsonPatch,
  ): Promise<Result<Versioned<TemplateRecord>, AppError>> {
    const current = await this.template(id, key);
    if (!current.ok) return current;
    if (current.value.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: current.value });
    }
    const document = patched(current.value.document, patch);
    if (!document.ok) return document;
    return this.replaceTemplate(id, key, expectedVersion, document.value);
  }

  /**
   * Publishes the instance (storefront §12.4), in the unit's transaction: its working copy, when
   * it has one, replaces it and is removed; a draft becomes the published instance and the one
   * published before a draft. The state published must be valid against the theme's manifest
   * (THM-014). Records a `publish` revision and `theme.published`.
   */
  async publish(id: Uuid, actor: ThemeActor): Promise<Result<InstanceView, AppError>> {
    const repository = this.#deps.themes();
    const previous = await repository.lockPublished();
    const instance = await repository.lock(id);
    if (instance?.workingCopyOf !== null) return err(notFoundError(THEME));
    const workingCopy = await repository.workingCopyOf(id);
    if (workingCopy !== null) await repository.lock(workingCopy.id);
    if (instance.role === 'published' && workingCopy === null) return err(NOTHING_TO_PUBLISH);

    const source = workingCopy ?? instance;
    const state = {
      settings: source.settings,
      templates: await repository.templates(source.id),
    };
    const { manifest } = await this.#major(instance);
    const issues = fieldIssuesOf(
      'settings',
      ((result) => (result.ok ? [] : result.error))(
        validateThemeSettings(state.settings, manifest),
      ),
    );
    for (const template of state.templates) {
      const result = validateTemplate(template.document, manifest, { key: template.key });
      if (!result.ok) issues.push(...fieldIssuesOf(`templates.${template.key}`, result.error));
    }
    if (issues.length > 0) {
      return err(
        validationError(issues, 'Some settings or templates are invalid; fix them first.'),
      );
    }

    const now = this.#deps.clock.now();
    let published = instance;
    if (workingCopy !== null) {
      published = await repository.overwrite(id, state, now);
      await repository.deleteInstance(workingCopy.id);
    }
    const replaced = instance.role === 'draft' ? (previous?.id ?? null) : null;
    if (instance.role === 'draft') published = await repository.swapPublished(id, replaced, now);
    await repository.addRevision({
      id: this.#deps.ids.next(),
      instanceId: id,
      kind: 'publish',
      snapshot: snapshotOf(state.settings, state.templates),
      createdBy: actor.type === 'user' ? actor.id : null,
      now,
    });
    await this.#deps.events.published({ instance: published, previous: replaced, occurredAt: now });
    return this.get(id);
  }

  /** An instance of the library; working copies are reached only through their instance. */
  async #find(id: Uuid): Promise<LibraryInstance | null> {
    const instance = await this.#deps.themes().find(id);
    return instance?.workingCopyOf === null ? instance : null;
  }

  /** The instance and what its edits read: its working copy when it has one, else itself. */
  async #editable(
    id: Uuid,
  ): Promise<{ readonly instance: LibraryInstance; readonly target: InstanceRecord } | null> {
    const instance = await this.#find(id);
    if (instance === null) return null;
    const workingCopy = instance.hasWorkingCopy
      ? await this.#deps.themes().workingCopyOf(id)
      : null;
    return { instance, target: workingCopy ?? instance };
  }

  /**
   * What an edit writes, locked for share: the working copy, created from the published instance
   * on its first change, or the draft itself. Null when the client's version is not the current
   * one, so that no working copy is created for a change that will not be made.
   */
  async #writable(
    instance: LibraryInstance,
    target: InstanceRecord,
    expectedVersion: number,
    template?: TemplateRecord,
  ): Promise<Result<InstanceRecord | null, AppError>> {
    const repository = this.#deps.themes();
    let writable = target;
    if (instance.role === 'published' && target.id === instance.id) {
      const current = template?.version ?? instance.version;
      if (current !== expectedVersion) return ok(null);
      writable = await repository.createWorkingCopy(
        instance,
        this.#deps.ids.next(),
        this.#deps.clock.now(),
      );
    }
    const locked = await repository.lockForEdit(writable.id);
    // A published instance is written only through its working copy: a draft that a publish made
    // the published one while this edit waited for its lock is not written.
    if (locked === null || (locked.workingCopyOf === null && locked.role === 'published')) {
      return err(PUBLISHED_MEANWHILE);
    }
    return ok(locked);
  }

  async #insert(
    id: Uuid,
    theme: CatalogEntry,
    major: CatalogMajor,
    name: string,
    role: 'published' | 'draft',
  ): Promise<void> {
    await insertInstance(this.#deps, { id, theme, major, name, role });
  }

  async #major(instance: InstanceRecord): Promise<CatalogMajor> {
    const theme = await this.#deps.catalog.entry(instance.themeId);
    const major = theme?.majors.find((candidate) => candidate.major === instance.major);
    // The platform ships every major its stores' instances pin (storefront §13).
    invariant(major !== undefined, `The catalog has major ${String(instance.major)} of its theme`);
    return major;
  }

  async #view(instance: LibraryInstance): Promise<InstanceView> {
    const theme = await this.#deps.catalog.entry(instance.themeId);
    invariant(theme !== null, `The catalog has the theme of instance ${instance.id}`);
    return { instance, theme, current: await this.#major(instance) };
  }

  async #done(id: Uuid): Promise<Result<Versioned<InstanceView>, AppError>> {
    const view = await this.get(id);
    return view.ok ? ok({ kind: 'done', value: view.value }) : view;
  }

  async #conflict<T>(id: Uuid): Promise<Result<Versioned<T, InstanceView>, AppError>> {
    const view = await this.get(id);
    return view.ok ? ok({ kind: 'conflict', current: view.value }) : view;
  }
}

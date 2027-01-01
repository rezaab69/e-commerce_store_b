// The themes module's use cases (storefront §5, §12.4; THM-001 to THM-003, THM-014). They run in
// the store's unit of work. Every write of settings or a template is validated against the theme's
// manifest and has its rich text sanitized. The published instance is never written directly: its
// changes go to its working copy, created on the first change with the published state and its
// versions, so that the `ETag` a client read stays valid. Publishing takes the store's published
// row first (`lockPublished`), so publishes of a store happen one after another, and an edit takes
// its instance for share, so a publish waits for the edits in flight and they for it.
import { THEME_VERSIONS_MAX } from '@sb/contracts';
import {
  type AppError,
  appError,
  applyPatch,
  err,
  type FieldIssue,
  invariant,
  type JsonPatch,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';
import {
  migrateInstance,
  type TemplateDocument,
  type ThemeManifest,
  validateTemplate,
  validateThemeSettings,
} from '@sb/theme-sdk/document';

import { changesBetween, sameContent, type StateChanges, type ThemeContent } from './changes.ts';
import { fieldIssuesOf, sanitizeSettings, sanitizeTemplate } from './documents.ts';
import type {
  CatalogEntry,
  CatalogMajor,
  CreatedPosition,
  InstanceRecord,
  JsonObject,
  LibraryInstance,
  RevisionRecord,
  TemplateRecord,
  ThemeActor,
  ThemesDependencies,
  ThemeSnapshot,
} from './ports.ts';

/** The theme every new store starts with (P3.2.3). */
/** What every new store starts with, so it cannot be retired (PLT-006). */
export const DEFAULT_THEME_SLUG = 'base';

/** An instance with its theme, and the version of the theme it renders with. */
export interface InstanceView {
  readonly instance: LibraryInstance;
  readonly theme: CatalogEntry;
  readonly current: CatalogMajor;
  /** The newest major that the platform offers, when it is newer than the instance's (THM-015). */
  readonly update: { readonly major: number; readonly version: string } | null;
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

/** What publishing an instance would change, and what keeps it from being published (P5.4.2). */
export interface ChangesView extends StateChanges {
  /** For a draft: the published instance whose place it would take. */
  readonly replaces: { readonly id: Uuid; readonly name: string } | null;
  readonly problems: readonly FieldIssue[];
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
const REVISION = 'Revision';

const PUBLISHED_MEANWHILE = appError(
  'conflict',
  'The theme was published, or its changes discarded, while you were editing it. Reload it and ' +
    'make your change again.',
);

const NOTHING_TO_DISCARD = appError('conflict', 'This theme has no unpublished changes.', {
  meta: { reason: 'nothing_to_discard' },
});

const NO_UPDATE = appError('conflict', 'There is no newer version of this theme.', {
  meta: { reason: 'no_theme_update' },
});

const UPDATE_FAILED = appError(
  'conflict',
  'Your design could not be moved to the new version of the theme. Nothing was changed.',
  { meta: { reason: 'theme_update_failed' } },
);

const NOTHING_TO_PUBLISH = appError(
  'conflict',
  'This theme is published and has no unpublished changes.',
  { meta: { reason: 'nothing_to_publish' } },
);

/** As the contracts' `ALTERNATE_TEMPLATES_MAX`, which a test compares. */
export const ALTERNATE_TEMPLATES_MAX = 50;

/** Of a type with a name of its own, such as `page.wide`; the section groups are none. */
const isAlternate = (key: string): boolean => key.includes('.') && !key.startsWith('group.');

const TEMPLATE_TAKEN = appError('conflict', 'The theme has a template of this name.', {
  issues: [{ path: 'name', code: 'taken', message: 'The theme has a template of this name.' }],
});

const TOO_MANY_TEMPLATES = appError(
  'conflict',
  `A theme has at most ${String(ALTERNATE_TEMPLATES_MAX)} alternate templates. Delete one first.`,
);

const USUAL_TEMPLATE = appError('conflict', 'The usual templates of a theme cannot be deleted.');

const PUBLISHED_CANNOT_BE_DELETED = appError(
  'conflict',
  'The published theme cannot be deleted. Publish another theme first.',
);

function snapshotOf({ settings, templates }: ThemeContent): ThemeSnapshot {
  return {
    settings,
    templates: Object.fromEntries(templates.map(({ key, document }) => [key, document])),
  };
}

function contentOf({ settings, templates }: ThemeSnapshot): ThemeContent {
  return {
    settings,
    templates: Object.entries(templates).map(([key, document]) => ({ key, document })),
  };
}

/** What keeps `content` from being published: its problems against the theme's manifest. */
function problemsOf({ settings, templates }: ThemeContent, manifest: ThemeManifest): FieldIssue[] {
  const checked = validateThemeSettings(settings, manifest);
  return [
    ...(checked.ok ? [] : fieldIssuesOf('settings', checked.error)),
    ...templates.flatMap(({ key, document }) => {
      const result = validateTemplate(document, manifest, { key });
      return result.ok ? [] : fieldIssuesOf(`templates.${key}`, result.error);
    }),
  ];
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
    return this.#deps.catalog.offered();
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
    const offered = await this.#deps.catalog.offered();
    const theme = offered.find(({ id }) => id === request.themeId);
    if (theme === undefined) return err(notFoundError(THEME));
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
   * the instance lacks is not found: `createTemplate` adds alternate ones.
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

  /**
   * Adds an alternate template (THM-010), such as `page.wide`, that begins as the usual one of its
   * type or as `copyOf`. What names it as its `templateSuffix` is shown with it once published.
   */
  async createTemplate(
    id: Uuid,
    request: { readonly type: string; readonly name: string; readonly copyOf?: string | undefined },
  ): Promise<Result<TemplateRecord, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const repository = this.#deps.themes();
    const { type, name, copyOf = type } = request;
    if (copyOf !== type && !copyOf.startsWith(`${type}.`)) {
      return err(
        validationError([
          { path: 'copyOf', code: 'invalid', message: 'Is not a template of the same type.' },
        ]),
      );
    }
    const templates = await repository.templates(found.target.id);
    const source = templates.find(({ key }) => key === copyOf);
    if (source === undefined) return err(notFoundError(TEMPLATE));
    if (templates.filter(({ key }) => isAlternate(key)).length >= ALTERNATE_TEMPLATES_MAX) {
      return err(TOO_MANY_TEMPLATES);
    }
    const target = await this.#writable(found.instance, found.target, source.version, source);
    if (!target.ok) return target;
    invariant(target.value !== null, 'The template was read at its version in this unit');
    const key = `${type}.${name}`;
    const added = await repository.insertTemplate(
      target.value.id,
      { key, document: source.document },
      this.#deps.clock.now(),
    );
    return added ? this.template(id, key) : err(TEMPLATE_TAKEN);
  }

  /** Removes an alternate template at the version the client read. */
  async deleteTemplate(
    id: Uuid,
    key: string,
    expectedVersion: number,
  ): Promise<Result<Versioned<void, TemplateRecord>, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const repository = this.#deps.themes();
    const existing = await repository.template(found.target.id, key);
    if (existing === null) return err(notFoundError(TEMPLATE));
    if (!isAlternate(key)) return err(USUAL_TEMPLATE);
    const target = await this.#writable(found.instance, found.target, expectedVersion, existing);
    if (!target.ok) return target;
    if (
      target.value !== null &&
      (await repository.deleteTemplate(target.value.id, key, expectedVersion))
    ) {
      return ok({ kind: 'done', value: undefined });
    }
    const current = await this.template(id, key);
    return current.ok ? ok({ kind: 'conflict', current: current.value }) : current;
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

    const state = await this.#stateOf(workingCopy ?? instance);
    const { manifest } = await this.#major(instance);
    const issues = problemsOf(state, manifest);
    if (issues.length > 0) {
      return err(
        validationError(issues, 'Some settings or templates are invalid; fix them first.'),
      );
    }

    const now = this.#deps.clock.now();
    if (instance.role === 'published' && (await repository.snapshot(id)) === null) {
      // The state it was installed with, which nobody published: so that it can be restored too.
      await this.#keep(id, 'publish', await this.#stateOf(instance), null, instance.createdAt);
    }
    let published = instance;
    if (workingCopy !== null) {
      published = await repository.overwrite(id, state, now);
      await repository.deleteInstance(workingCopy.id);
    }
    const replaced = instance.role === 'draft' ? (previous?.id ?? null) : null;
    if (instance.role === 'draft') published = await repository.swapPublished(id, replaced, now);
    await this.#keep(id, 'publish', state, actor, now);
    await this.#deps.events.published({ instance: published, previous: replaced, occurredAt: now });
    return this.get(id);
  }

  /** What `publish` would change now, and what would make it refuse. */
  async changes(id: Uuid): Promise<Result<ChangesView, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const { instance, target } = found;
    const state = await this.#stateOf(target);
    const problems = problemsOf(state, (await this.#major(instance)).manifest);
    if (instance.role === 'draft') {
      const published = await this.#deps.themes().published();
      return ok({
        replaces: published === null ? null : { id: published.id, name: published.name },
        settings: [],
        templates: [],
        problems,
      });
    }
    const shown = target.id === instance.id ? state : await this.#stateOf(instance);
    return ok({ replaces: null, ...changesBetween(shown, state), problems });
  }

  /** Deletes the working copy, so that the instance is as it was last published (P5.4.1). */
  async discard(id: Uuid): Promise<Result<InstanceView, AppError>> {
    const locked = await this.#lockWithCopy(id);
    if (locked === null) return err(notFoundError(THEME));
    if (locked.workingCopy === null) return err(NOTHING_TO_DISCARD);
    await this.#dropCopy(locked.instance, locked.workingCopy);
    return this.get(id);
  }

  /** Adds a draft with what the instance holds, its unpublished changes included (THM-009). */
  async duplicate(storeId: Uuid, id: Uuid, name: string): Promise<Result<InstanceView, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const repository = this.#deps.themes();
    const allowed = await this.#deps.limits.allowsMore(storeId, await repository.count(), 1);
    if (!allowed.ok) return allowed;
    const { settings, templates } = await this.#stateOf(found.target);
    const copy = this.#deps.ids.next();
    await repository.insert({
      id: copy,
      themeId: found.instance.themeId,
      major: found.instance.major,
      name,
      role: 'draft',
      settings,
      templates,
      now: this.#deps.clock.now(),
    });
    return this.get(copy);
  }

  /**
   * Adds a draft of the theme's newest major with what the instance holds, its unpublished changes
   * included, converted by the theme's own migrations (THM-015; storefront §13). The instance stays
   * as it is: the merchant looks at the draft and publishes it, or deletes it. A template that only
   * the new version has begins as its default.
   */
  async prepareUpdate(
    storeId: Uuid,
    id: Uuid,
    name: string,
  ): Promise<Result<InstanceView, AppError>> {
    const found = await this.#editable(id);
    if (found === null) return err(notFoundError(THEME));
    const { theme } = await this.#view(found.instance);
    const next = await this.#updateOf(found.instance, theme);
    if (next === null) return err(NO_UPDATE);
    const repository = this.#deps.themes();
    const allowed = await this.#deps.limits.allowsMore(storeId, await repository.count(), 1);
    if (!allowed.ok) return allowed;
    const { settings, templates } = snapshotOf(await this.#stateOf(found.target));
    const { manifest, migrations } = next;
    const migrated = migrateInstance(
      { settings, templates },
      { from: found.instance.major, migrations, manifest },
    );
    if (!migrated.ok) {
      this.#deps.onFailedUpdate({ theme: theme.slug, to: next.version, issues: migrated.error });
      return err(UPDATE_FAILED);
    }
    const documents = { ...next.templates, ...migrated.value.templates };
    const draft = this.#deps.ids.next();
    await repository.insert({
      id: draft,
      themeId: theme.id,
      major: next.major,
      name,
      role: 'draft',
      // Migrations are the theme's code: what they return is cleaned as what a merchant sends.
      settings: sanitizeSettings(manifest.settings, migrated.value.settings, this.#deps.sanitize),
      templates: Object.entries(documents).map(([key, document]) => ({
        key,
        // Verified boundary: the migration's result and the defaults were validated as documents.
        document: sanitizeTemplate(document as TemplateDocument, manifest, this.#deps.sanitize),
      })),
      now: this.#deps.clock.now(),
    });
    return this.get(draft);
  }

  /** The instance's history, newest first (THM-008). */
  async revisions(
    id: Uuid,
    after: CreatedPosition | null,
    limit: number,
  ): Promise<Result<RevisionRecord[], AppError>> {
    if ((await this.#find(id)) === null) return err(notFoundError(THEME));
    return ok(await this.#deps.themes().revisions(id, after, limit));
  }

  /** Keeps the instance as it is now, unpublished changes included, under a name (THM-019). */
  async saveVersion(
    id: Uuid,
    label: string,
    actor: ThemeActor,
  ): Promise<Result<RevisionRecord, AppError>> {
    // Locked, so that two at once do not pass the limit together, and no publish comes between.
    const locked = await this.#lockWithCopy(id);
    if (locked === null) return err(notFoundError(THEME));
    if ((await this.#deps.themes().countVersions(id)) >= THEME_VERSIONS_MAX) {
      return err(
        appError('conflict', 'This theme has too many saved versions.', {
          meta: { reason: 'theme_version_limit' },
        }),
      );
    }
    const state = await this.#stateOf(locked.workingCopy ?? locked.instance);
    return ok(await this.#keep(id, 'manual', state, actor, this.#deps.clock.now(), label));
  }

  /**
   * Makes a revision the unpublished state of the instance (P5.4.3): of its working copy, made when
   * there is none, or of the draft itself. A template that the revision does not know stays. The
   * unpublished state it replaces is kept as an `autosave` revision, unless the newest one holds it.
   * It may be a state that is no longer valid; publishing it is refused then.
   */
  async restore(
    id: Uuid,
    revisionId: Uuid,
    actor: ThemeActor,
  ): Promise<Result<InstanceView, AppError>> {
    const repository = this.#deps.themes();
    const locked = await this.#lockWithCopy(id);
    if (locked === null) return err(notFoundError(THEME));
    const { instance, workingCopy } = locked;
    const snapshot = await repository.snapshot(id, revisionId);
    if (snapshot === null) return err(notFoundError(REVISION));

    const now = this.#deps.clock.now();
    const current = await this.#stateOf(workingCopy ?? instance);
    const restored = {
      settings: snapshot.settings,
      templates: [
        ...contentOf(snapshot).templates,
        ...current.templates.filter(({ key }) => snapshot.templates[key] === undefined),
      ].map(({ key, document }) => ({ key, document, version: 1 })),
    };
    if (sameContent(current, restored)) return this.get(id);
    if (workingCopy !== null || instance.role === 'draft') {
      const newest = await repository.snapshot(id);
      if (newest === null || !sameContent(current, contentOf(newest))) {
        await this.#keep(id, 'autosave', current, actor, now);
      }
    }
    if (workingCopy !== null && sameContent(await this.#stateOf(instance), restored)) {
      // What is published already: nothing is left to publish.
      await this.#dropCopy(instance, workingCopy);
      return this.get(id);
    }
    const target =
      workingCopy ??
      (instance.role === 'draft'
        ? instance
        : await repository.createWorkingCopy(instance, this.#deps.ids.next(), now));
    await repository.overwrite(target.id, { ...restored, version: 1 }, now);
    return this.get(id);
  }

  /** The settings and templates of an instance's own row, or a working copy's. */
  async #stateOf(instance: InstanceRecord): Promise<{
    readonly settings: JsonObject;
    readonly version: number;
    readonly templates: readonly TemplateRecord[];
  }> {
    return {
      settings: instance.settings,
      version: instance.version,
      templates: await this.#deps.themes().templates(instance.id),
    };
  }

  /** An instance of the library and its working copy, locked in the order a publish locks them. */
  async #lockWithCopy(id: Uuid): Promise<{
    readonly instance: InstanceRecord;
    readonly workingCopy: InstanceRecord | null;
  } | null> {
    const repository = this.#deps.themes();
    const instance = await repository.lock(id);
    if (instance?.workingCopyOf !== null) return null;
    const workingCopy = await repository.workingCopyOf(id);
    return {
      instance,
      workingCopy: workingCopy === null ? null : await repository.lock(workingCopy.id),
    };
  }

  /**
   * Deletes the working copy. The versions of the instance go on from the copy's, so that an `ETag`
   * a client has of the copy never names another document.
   */
  async #dropCopy(instance: InstanceRecord, workingCopy: InstanceRecord): Promise<void> {
    const repository = this.#deps.themes();
    const own = await this.#stateOf(instance);
    const dropped = await this.#stateOf(workingCopy);
    const templates = own.templates.map((template) => {
      const other = dropped.templates.find(({ key }) => key === template.key);
      if (other === undefined) return template;
      const same = sameContent(
        { settings: {}, templates: [template] },
        { settings: {}, templates: [other] },
      );
      return { ...template, version: same ? other.version : other.version + 1 };
    });
    await repository.overwrite(
      instance.id,
      { settings: own.settings, version: dropped.version + 1, templates },
      this.#deps.clock.now(),
    );
    await repository.deleteInstance(workingCopy.id);
  }

  async #keep(
    instanceId: Uuid,
    kind: RevisionRecord['kind'],
    content: ThemeContent,
    actor: ThemeActor | null,
    now: Date,
    label: string | null = null,
  ): Promise<RevisionRecord> {
    const id = this.#deps.ids.next();
    const createdBy = actor?.type === 'user' ? actor.id : null;
    const snapshot = snapshotOf(content);
    await this.#deps
      .themes()
      .addRevision({ id, instanceId, kind, label, snapshot, createdBy, now });
    return { id, kind, label, createdBy, createdAt: now };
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
    const locked = await repository.lockForEdit(
      writable.id,
      template === undefined ? 'settings' : 'template',
    );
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
    const current = await this.#major(instance);
    return { instance, theme, current, update: await this.#updateOf(instance, theme) };
  }

  /** The newest major on offer beyond the instance's. Only a theme that ships one is asked about. */
  async #updateOf(instance: InstanceRecord, theme: CatalogEntry): Promise<CatalogMajor | null> {
    if (!theme.majors.some(({ major }) => major > instance.major)) return null;
    const offered = (await this.#deps.catalog.offered()).find(({ id }) => id === theme.id);
    const newest = offered?.majors.at(-1);
    return newest !== undefined && newest.major > instance.major ? newest : null;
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

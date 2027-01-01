// What the themes module's use cases need from the outside: the store's theme instances and their
// templates (`tenant.theme_*`), the catalog of themes the platform ships, the plan's limit, the
// rich-text sanitizer and the outbox.
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';
import type { MigrationIssue, ThemeManifest, ThemeMigration } from '@sb/theme-sdk/document';

import type { Sanitize } from './documents.ts';

type InstanceRole = 'published' | 'draft';

export type JsonObject = Readonly<Record<string, unknown>>;

export interface InstanceRecord {
  readonly id: Uuid;
  readonly themeId: Uuid;
  readonly major: number;
  readonly name: string;
  readonly role: InstanceRole;
  /** Set for a working copy: the instance it edits. */
  readonly workingCopyOf: Uuid | null;
  readonly settings: JsonObject;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** An instance of the library, and whether it has a working copy. */
export interface LibraryInstance extends InstanceRecord {
  readonly hasWorkingCopy: boolean;
}

export interface TemplateRecord {
  readonly key: string;
  readonly document: JsonObject;
  readonly version: number;
  readonly updatedAt: Date;
}

interface NewTemplate {
  readonly key: string;
  readonly document: JsonObject;
}

export interface CreatedPosition {
  readonly createdAt: Date;
  readonly id: Uuid;
}

export interface NewInstance {
  readonly id: Uuid;
  readonly themeId: Uuid;
  readonly major: number;
  readonly name: string;
  readonly role: InstanceRole;
  readonly settings: JsonObject;
  readonly templates: readonly NewTemplate[];
  readonly now: Date;
}

/** The settings and templates an instance is given, each with the least version it is to have. */
export interface ThemeState {
  readonly settings: JsonObject;
  /** Of the instance, and so of its settings. */
  readonly version: number;
  readonly templates: readonly Pick<TemplateRecord, 'key' | 'document' | 'version'>[];
}

type RevisionKind = 'publish' | 'autosave' | 'manual';

/** A revision in the theme's history, without its snapshot. */
export interface RevisionRecord {
  readonly id: Uuid;
  readonly kind: RevisionKind;
  readonly label: string | null;
  readonly createdBy: Uuid | null;
  readonly createdAt: Date;
}

/** What a revision keeps: the settings, and every template's document by key. */
export interface ThemeSnapshot {
  readonly settings: JsonObject;
  readonly templates: Readonly<Record<string, JsonObject>>;
}

/** The store's theme instances, through the open unit of work. */
export interface ThemeRepository {
  /** The library, working copies left out, from `after` on. */
  list(after: CreatedPosition | null, limit: number): Promise<LibraryInstance[]>;
  /** How many instances the library holds, working copies left out. */
  count(): Promise<number>;
  find(id: Uuid): Promise<LibraryInstance | null>;
  /** The store's published instance. */
  published(): Promise<InstanceRecord | null>;
  /** The working copy of `id`, if it has one. */
  workingCopyOf(id: Uuid): Promise<InstanceRecord | null>;
  insert(instance: NewInstance): Promise<void>;
  /**
   * Creates the working copy of the instance `of`, with its settings, templates and versions,
   * as they are once no publish holds it, unless it has one already. Returns the working copy.
   */
  createWorkingCopy(of: InstanceRecord, id: Uuid, now: Date): Promise<InstanceRecord>;
  /** Changes the name while the instance has `expectedVersion`; null when it has another. */
  rename(
    id: Uuid,
    expectedVersion: number,
    name: string,
    now: Date,
  ): Promise<InstanceRecord | null>;
  /** Deletes a draft that has `expectedVersion`; false when it has another, or is published. */
  deleteDraft(id: Uuid, expectedVersion: number): Promise<boolean>;
  /** Replaces the settings while the instance has `expectedVersion`; null otherwise. */
  replaceSettings(
    id: Uuid,
    expectedVersion: number,
    settings: JsonObject,
    now: Date,
  ): Promise<InstanceRecord | null>;
  /** Adds a template; false when the instance has one of its key. */
  insertTemplate(
    instanceId: Uuid,
    template: { readonly key: string; readonly document: JsonObject },
    now: Date,
  ): Promise<boolean>;
  /** Removes a template that has `expectedVersion`; false when it has another. */
  deleteTemplate(instanceId: Uuid, key: string, expectedVersion: number): Promise<boolean>;
  templates(instanceId: Uuid): Promise<TemplateRecord[]>;
  template(instanceId: Uuid, key: string): Promise<TemplateRecord | null>;
  /** Replaces a template's document while it has `expectedVersion`; null otherwise. */
  replaceTemplate(
    instanceId: Uuid,
    key: string,
    expectedVersion: number,
    document: JsonObject,
    now: Date,
  ): Promise<TemplateRecord | null>;
  /**
   * Takes the store's publish lock, so publishes of one store happen one after another, then locks
   * its published instance (`FOR UPDATE`). Every publish calls this first.
   */
  lockPublished(): Promise<InstanceRecord | null>;
  /** Locks an instance against concurrent publishes and edits; null when it is gone. */
  lock(id: Uuid): Promise<InstanceRecord | null>;
  /**
   * Locks an instance for an edit, so that a publish waits for it; null when gone. `for share` for
   * an edit of a template, which others may go beside; alone for one of the instance's own row.
   */
  lockForEdit(id: Uuid, edited: 'settings' | 'template'): Promise<InstanceRecord | null>;
  /**
   * Gives `target` the settings and templates of `state`: a template whose document changed gets
   * a new version, one `state` lacks is removed. Bumps the instance's version. No version is lower
   * than the state's, so that one version never stands for two documents.
   */
  overwrite(target: Uuid, state: ThemeState, now: Date): Promise<InstanceRecord>;
  /** Makes `id` the published instance and the one published before, if any, a draft. */
  swapPublished(id: Uuid, previous: Uuid | null, now: Date): Promise<InstanceRecord>;
  deleteInstance(id: Uuid): Promise<void>;
  /** Whether anything of the store's themes was ever published by somebody (P5-WP4). */
  hasRevisions(): Promise<boolean>;
  addRevision(revision: {
    readonly id: Uuid;
    readonly instanceId: Uuid;
    readonly kind: RevisionKind;
    readonly label: string | null;
    readonly snapshot: ThemeSnapshot;
    readonly createdBy: Uuid | null;
    readonly now: Date;
  }): Promise<void>;
  /** How many versions of the instance were saved under a name. */
  countVersions(instanceId: Uuid): Promise<number>;
  /** The instance's revisions, newest first, from `after` on. */
  revisions(
    instanceId: Uuid,
    after: CreatedPosition | null,
    limit: number,
  ): Promise<RevisionRecord[]>;
  /** What the revision `id` of the instance keeps, or its newest one's without `id`. */
  snapshot(instanceId: Uuid, id?: Uuid): Promise<ThemeSnapshot | null>;
}

/** A link that shows a theme (THM-011). */
export interface PreviewLinkRecord {
  readonly id: Uuid;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

/** The store's preview links, through the open unit of work. */
export interface PreviewLinkRepository {
  /** The theme's links that are neither expired nor revoked at `now`, newest first. */
  valid(themeId: Uuid, now: Date): Promise<PreviewLinkRecord[]>;
  insert(
    link: PreviewLinkRecord & {
      readonly themeId: Uuid;
      readonly tokenHash: string;
      readonly createdBy: Uuid | null;
    },
  ): Promise<void>;
  /** Whether it ended a valid link of the theme. */
  revoke(themeId: Uuid, id: Uuid, now: Date): Promise<boolean>;
  /** Deletes the theme's links that have expired or were revoked. */
  deleteEnded(themeId: Uuid, now: Date): Promise<void>;
  /** The theme of the valid link with this hash. */
  themeOf(tokenHash: string, now: Date): Promise<Uuid | null>;
}

/** Who has a theme open in the editor (P5.4.6). */
export interface ThemePresence {
  /** Notes that `userId` has it open, and answers who else does, in a stable order. */
  announce(storeId: Uuid, themeId: Uuid, userId: Uuid): Promise<readonly Uuid[]>;
}

/** A theme of the catalog, with the package of each major version the platform ships. */
export interface CatalogEntry {
  readonly id: Uuid;
  readonly slug: string;
  readonly name: string;
  readonly author: string;
  /** By major version, newest major last. */
  readonly majors: readonly CatalogMajor[];
}

export interface CatalogMajor {
  readonly major: number;
  readonly version: string;
  readonly manifest: ThemeManifest;
  /** The default document of every template type and section group, by key. */
  readonly templates: JsonObject;
  /** By the major they convert to: how a design of an older major becomes one of this. */
  readonly migrations: Readonly<Record<number, ThemeMigration>>;
  /** The theme's text by language, for an editor's labels; empty for a theme without it. */
  readonly locales: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  readonly defaultLocale: string;
}

/** The theme catalog (`platform.themes`, `theme_versions`), as the API process knows it. */
export interface ThemeCatalog {
  /** What stores may add now: neither retired nor withdrawn by platform staff (PLT-006). */
  offered(): Promise<readonly CatalogEntry[]>;
  entries(): Promise<readonly CatalogEntry[]>;
  entry(themeId: Uuid): Promise<CatalogEntry | null>;
  bySlug(slug: string): Promise<CatalogEntry | null>;
}

/** The store's plan: whether it may keep `adding` more instances (`themes.max_instances`). */
export interface ThemeLimits {
  allowsMore(storeId: Uuid, instances: number, adding: number): Promise<Result<void, AppError>>;
}

export interface PublishedEvent {
  readonly instance: InstanceRecord;
  readonly previous: Uuid | null;
  readonly occurredAt: Date;
}

export interface ThemeEvents {
  published(event: PublishedEvent): Promise<void>;
}

/** Who acts: a user of the store, or the system (provisioning, the platform CLI). */
export type ThemeActor = { readonly type: 'user'; readonly id: Uuid } | { readonly type: 'system' };

export interface FailedUpdate {
  readonly theme: string;
  /** The version it was to become. */
  readonly to: string;
  readonly issues: readonly MigrationIssue[];
}

export interface ThemesDependencies {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly themes: () => ThemeRepository;
  readonly catalog: ThemeCatalog;
  readonly limits: ThemeLimits;
  readonly sanitize: Sanitize;
  /** Told when a theme's migrations did not give a valid design: a mistake of the theme's. */
  readonly onFailedUpdate: (failure: FailedUpdate) => void;
  readonly events: ThemeEvents;
}

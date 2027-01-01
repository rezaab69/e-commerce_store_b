// In-memory adapters of the themes ports, for the use-case unit tests (testing strategy §7). Row
// locks, constraints, the outbox and row-level security are proven by the integration tests
// against PostgreSQL.
import { createUuidV7Generator, err, type ManualClock, manualClock, ok, type Uuid } from '@sb/core';
import { BASE_THEME } from '@sb/theme-base/package';
import type { ThemePackage } from '@sb/theme-sdk/document';

import { RandomSecretTokens } from '../../../runtime/security/secret-tokens.ts';
import { planLimitExceeded } from '../../billing/index.ts';
import type {
  CatalogEntry,
  FailedUpdate,
  CreatedPosition,
  InstanceRecord,
  JsonObject,
  LibraryInstance,
  NewInstance,
  PreviewLinkRecord,
  PreviewLinkRepository,
  PublishedEvent,
  RevisionRecord,
  TemplateRecord,
  ThemeCatalog,
  ThemeRepository,
  ThemeSnapshot,
  ThemeState,
} from '../application/ports.ts';
import { PreviewLinks } from '../application/preview-links.ts';
import { ShownThemes } from '../application/shown-themes.ts';
import { ThemeUseCases } from '../application/themes.ts';

interface StoredRevision extends RevisionRecord {
  readonly instanceId: Uuid;
  readonly snapshot: ThemeSnapshot;
}

function byCreation(a: CreatedPosition, b: CreatedPosition): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

class InMemoryThemes implements ThemeRepository {
  readonly instances = new Map<Uuid, InstanceRecord>();
  /** By instance, then key. */
  readonly documents = new Map<Uuid, Map<string, TemplateRecord>>();
  /** In the order they were kept. */
  readonly kept: StoredRevision[] = [];
  /** Instances a concurrent publish deleted before an edit locked them. */
  readonly vanishOnLock = new Set<Uuid>();
  /** Drafts a concurrent publish made the published instance before an edit locked them. */
  readonly publishOnLock = new Set<Uuid>();

  #library(instance: InstanceRecord): LibraryInstance {
    const hasWorkingCopy = [...this.instances.values()].some(
      ({ workingCopyOf }) => workingCopyOf === instance.id,
    );
    return { ...instance, hasWorkingCopy };
  }

  list(after: CreatedPosition | null, limit: number): Promise<LibraryInstance[]> {
    return Promise.resolve(
      [...this.instances.values()]
        .filter(({ workingCopyOf }) => workingCopyOf === null)
        .sort(byCreation)
        .filter((row) => after === null || byCreation(row, after) > 0)
        .slice(0, limit)
        .map((row) => this.#library(row)),
    );
  }

  count(): Promise<number> {
    return Promise.resolve(
      [...this.instances.values()].filter(({ workingCopyOf }) => workingCopyOf === null).length,
    );
  }

  find(id: Uuid): Promise<LibraryInstance | null> {
    const instance = this.instances.get(id);
    return Promise.resolve(instance === undefined ? null : this.#library(instance));
  }

  published(): Promise<InstanceRecord | null> {
    return Promise.resolve(
      [...this.instances.values()].find(({ role }) => role === 'published') ?? null,
    );
  }

  workingCopyOf(id: Uuid): Promise<InstanceRecord | null> {
    return Promise.resolve(
      [...this.instances.values()].find(({ workingCopyOf }) => workingCopyOf === id) ?? null,
    );
  }

  insert(instance: NewInstance): Promise<void> {
    this.instances.set(instance.id, {
      id: instance.id,
      themeId: instance.themeId,
      major: instance.major,
      name: instance.name,
      role: instance.role,
      workingCopyOf: null,
      settings: instance.settings,
      version: 1,
      createdAt: instance.now,
      updatedAt: instance.now,
    });
    this.documents.set(
      instance.id,
      new Map(
        instance.templates.map(({ key, document }) => [
          key,
          { key, document, version: 1, updatedAt: instance.now },
        ]),
      ),
    );
    return Promise.resolve();
  }

  async createWorkingCopy(of: InstanceRecord, id: Uuid, now: Date): Promise<InstanceRecord> {
    const existing = await this.workingCopyOf(of.id);
    if (existing !== null) return existing;
    const copy: InstanceRecord = {
      ...of,
      id,
      role: 'draft',
      workingCopyOf: of.id,
      createdAt: now,
      updatedAt: now,
    };
    this.instances.set(id, copy);
    this.documents.set(id, new Map(this.documents.get(of.id)));
    return copy;
  }

  #change(
    id: Uuid,
    expectedVersion: number,
    change: Partial<InstanceRecord>,
    now: Date,
  ): InstanceRecord | null {
    const instance = this.instances.get(id);
    if (instance?.version !== expectedVersion) return null;
    const changed = { ...instance, ...change, version: instance.version + 1, updatedAt: now };
    this.instances.set(id, changed);
    return changed;
  }

  rename(
    id: Uuid,
    expectedVersion: number,
    name: string,
    now: Date,
  ): Promise<InstanceRecord | null> {
    return Promise.resolve(this.#change(id, expectedVersion, { name }, now));
  }

  deleteDraft(id: Uuid, expectedVersion: number): Promise<boolean> {
    const instance = this.instances.get(id);
    if (instance?.role !== 'draft' || instance.version !== expectedVersion) {
      return Promise.resolve(false);
    }
    this.#delete(id);
    return Promise.resolve(true);
  }

  replaceSettings(
    id: Uuid,
    expectedVersion: number,
    settings: JsonObject,
    now: Date,
  ): Promise<InstanceRecord | null> {
    return Promise.resolve(this.#change(id, expectedVersion, { settings }, now));
  }

  insertTemplate(
    instanceId: Uuid,
    { key, document }: { readonly key: string; readonly document: JsonObject },
    now: Date,
  ): Promise<boolean> {
    const templates = this.documents.get(instanceId);
    if (templates === undefined || templates.has(key)) return Promise.resolve(false);
    templates.set(key, { key, document, version: 1, updatedAt: now });
    return Promise.resolve(true);
  }

  deleteTemplate(instanceId: Uuid, key: string, expectedVersion: number): Promise<boolean> {
    const templates = this.documents.get(instanceId);
    if (templates?.get(key)?.version !== expectedVersion) return Promise.resolve(false);
    return Promise.resolve(templates.delete(key));
  }

  templates(instanceId: Uuid): Promise<TemplateRecord[]> {
    return Promise.resolve(
      [...(this.documents.get(instanceId)?.values() ?? [])].sort((a, b) =>
        a.key < b.key ? -1 : 1,
      ),
    );
  }

  template(instanceId: Uuid, key: string): Promise<TemplateRecord | null> {
    return Promise.resolve(this.documents.get(instanceId)?.get(key) ?? null);
  }

  replaceTemplate(
    instanceId: Uuid,
    key: string,
    expectedVersion: number,
    document: JsonObject,
    now: Date,
  ): Promise<TemplateRecord | null> {
    const templates = this.documents.get(instanceId);
    const template = templates?.get(key);
    if (templates === undefined || template?.version !== expectedVersion) {
      return Promise.resolve(null);
    }
    const replaced = { key, document, version: template.version + 1, updatedAt: now };
    templates.set(key, replaced);
    return Promise.resolve(replaced);
  }

  lockPublished(): Promise<InstanceRecord | null> {
    return this.published();
  }

  lock(id: Uuid): Promise<InstanceRecord | null> {
    return Promise.resolve(this.instances.get(id) ?? null);
  }

  lockForEdit(id: Uuid): Promise<InstanceRecord | null> {
    if (this.vanishOnLock.has(id)) this.#delete(id);
    const instance = this.instances.get(id);
    if (this.publishOnLock.has(id) && instance !== undefined) {
      this.instances.set(id, { ...instance, role: 'published', version: instance.version + 1 });
    }
    return this.lock(id);
  }

  overwrite(target: Uuid, state: ThemeState, now: Date): Promise<InstanceRecord> {
    const instance = this.instances.get(target);
    if (instance === undefined) throw new Error(`No instance ${target}`);
    const before = this.documents.get(target) ?? new Map<string, TemplateRecord>();
    const after = new Map<string, TemplateRecord>();
    for (const { key, document, version } of state.templates) {
      const old = before.get(key);
      const same = old !== undefined && JSON.stringify(old.document) === JSON.stringify(document);
      after.set(key, {
        key,
        document,
        version: Math.max(version, (old?.version ?? 0) + (same ? 0 : 1)),
        updatedAt: same ? old.updatedAt : now,
      });
    }
    this.documents.set(target, after);
    const changed = {
      ...instance,
      settings: state.settings,
      version: Math.max(state.version, instance.version + 1),
      updatedAt: now,
    };
    this.instances.set(target, changed);
    return Promise.resolve(changed);
  }

  swapPublished(id: Uuid, previous: Uuid | null, now: Date): Promise<InstanceRecord> {
    const bump = (instanceId: Uuid, role: 'published' | 'draft'): InstanceRecord => {
      const instance = this.instances.get(instanceId);
      if (instance === undefined) throw new Error(`No instance ${instanceId}`);
      const changed = { ...instance, role, version: instance.version + 1, updatedAt: now };
      this.instances.set(instanceId, changed);
      return changed;
    };
    if (previous !== null) bump(previous, 'draft');
    return Promise.resolve(bump(id, 'published'));
  }

  deleteInstance(id: Uuid): Promise<void> {
    this.#delete(id);
    return Promise.resolve();
  }

  hasRevisions() {
    return Promise.resolve(this.kept.length > 0);
  }

  addRevision({
    now,
    ...revision
  }: Omit<StoredRevision, 'createdAt'> & { readonly now: Date }): Promise<void> {
    this.kept.push({ ...revision, createdAt: now });
    return Promise.resolve();
  }

  countVersions(instanceId: Uuid): Promise<number> {
    return Promise.resolve(
      this.#history(instanceId).filter(({ kind }) => kind === 'manual').length,
    );
  }

  #history(instanceId: Uuid): StoredRevision[] {
    return this.kept
      .filter((revision) => revision.instanceId === instanceId)
      .sort((a, b) => byCreation(b, a));
  }

  revisions(
    instanceId: Uuid,
    after: CreatedPosition | null,
    limit: number,
  ): Promise<RevisionRecord[]> {
    return Promise.resolve(
      this.#history(instanceId)
        .filter((row) => after === null || byCreation(row, after) < 0)
        .slice(0, limit),
    );
  }

  snapshot(instanceId: Uuid, id?: Uuid): Promise<ThemeSnapshot | null> {
    const found = this.#history(instanceId).find((row) => id === undefined || row.id === id);
    return Promise.resolve(found?.snapshot ?? null);
  }

  #delete(id: Uuid): void {
    for (const instance of [...this.instances.values()]) {
      if (instance.workingCopyOf === id) this.#delete(instance.id);
    }
    this.instances.delete(id);
    this.documents.delete(id);
  }
}

interface StoredLink extends PreviewLinkRecord {
  readonly themeId: Uuid;
  readonly tokenHash: string;
  readonly createdBy: Uuid | null;
  readonly revokedAt?: Date;
}

class InMemoryLinks implements PreviewLinkRepository {
  stored: StoredLink[] = [];

  #opens = (now: Date) => (link: StoredLink) =>
    link.revokedAt === undefined && link.expiresAt > now;

  valid(themeId: Uuid, now: Date): Promise<PreviewLinkRecord[]> {
    return Promise.resolve(
      this.stored
        .filter((link) => link.themeId === themeId)
        .filter(this.#opens(now))
        .sort((a, b) => byCreation(b, a)),
    );
  }

  insert(link: StoredLink): Promise<void> {
    this.stored.push(link);
    return Promise.resolve();
  }

  revoke(themeId: Uuid, id: Uuid, now: Date): Promise<boolean> {
    const link = this.stored.filter(this.#opens(now)).find((it) => it.id === id);
    if (link?.themeId !== themeId) return Promise.resolve(false);
    this.stored = this.stored.map((it) => (it === link ? { ...it, revokedAt: now } : it));
    return Promise.resolve(true);
  }

  deleteEnded(themeId: Uuid, now: Date): Promise<void> {
    const opens = this.#opens(now);
    this.stored = this.stored.filter((link) => link.themeId !== themeId || opens(link));
    return Promise.resolve();
  }

  themeOf(tokenHash: string, now: Date): Promise<Uuid | null> {
    const link = this.stored.filter(this.#opens(now)).find((it) => it.tokenHash === tokenHash);
    return Promise.resolve(link?.themeId ?? null);
  }
}

/** A catalog of the given packages, with fixed identifiers by slug; the newest major last. */
function catalogOf(
  packages: readonly ThemePackage[],
  ids: Readonly<Record<string, Uuid>>,
): ThemeCatalog & { readonly entriesList: readonly CatalogEntry[] } {
  const entriesList = [...new Set(packages.map(({ slug }) => slug))].map((slug): CatalogEntry => {
    const id = ids[slug];
    const majors = packages.filter((pkg) => pkg.slug === slug);
    const [first] = majors;
    if (id === undefined || first === undefined) throw new Error('One identifier per theme');
    return {
      id,
      slug,
      name: first.name,
      author: first.author,
      majors: majors.map((pkg) => ({
        major: pkg.manifest.major,
        version: pkg.manifest.version,
        manifest: pkg.manifest,
        templates: pkg.templates,
        migrations: pkg.migrations ?? {},
        locales: pkg.locales ?? {},
        defaultLocale: pkg.defaultLocale ?? 'en',
      })),
    };
  });
  return {
    entriesList,
    entries: () => Promise.resolve(entriesList),
    offered: () => Promise.resolve(entriesList),
    entry: (themeId) => Promise.resolve(entriesList.find(({ id }) => id === themeId) ?? null),
    bySlug: (slug) => Promise.resolve(entriesList.find((entry) => entry.slug === slug) ?? null),
  };
}

export interface ThemesTestbed {
  readonly useCases: ThemeUseCases;
  /** What the Storefront API reads of the same themes. */
  readonly shown: ShownThemes;
  readonly themes: InMemoryThemes;
  readonly links: PreviewLinks;
  readonly storedLinks: InMemoryLinks;
  readonly failedUpdates: readonly FailedUpdate[];
  readonly clock: ManualClock;
  readonly events: PublishedEvent[];
  readonly baseThemeId: Uuid;
  readonly storeId: Uuid;
  /** The plan's `themes.max_instances`; null for unlimited. */
  maxInstances: number | null;
}

export function createThemesTestbed(
  packages: readonly ThemePackage[] = [BASE_THEME],
): ThemesTestbed {
  const clock = manualClock(new Date('2026-12-10T10:00:00.000Z'));
  const ids = createUuidV7Generator({ clock });
  const baseThemeId = ids.next();
  const storeId = ids.next();
  const themes = new InMemoryThemes();
  const events: PublishedEvent[] = [];
  const storedLinks = new InMemoryLinks();
  const catalog = catalogOf(packages, { base: baseThemeId });
  const failedUpdates: FailedUpdate[] = [];
  const testbed: { -readonly [K in keyof ThemesTestbed]: ThemesTestbed[K] } = {
    themes,
    storedLinks,
    links: new PreviewLinks({
      clock,
      ids,
      tokens: new RandomSecretTokens(),
      themes: () => themes,
      links: () => storedLinks,
    }),
    shown: new ShownThemes({ themes: () => themes, catalog }),
    clock,
    events,
    baseThemeId,
    storeId,
    failedUpdates,
    maxInstances: null,
    useCases: undefined as unknown as ThemeUseCases,
  };
  testbed.useCases = new ThemeUseCases({
    clock,
    ids,
    themes: () => themes,
    catalog,
    limits: {
      allowsMore: (_storeId, instances, adding) => {
        const limit = testbed.maxInstances;
        return Promise.resolve(
          limit === null || instances + adding <= limit
            ? ok(undefined)
            : err(planLimitExceeded('themes.max_instances', limit)),
        );
      },
    },
    onFailedUpdate: (failure) => {
      failedUpdates.push(failure);
    },
    sanitize: (html) => html.replaceAll(/<script.*?<\/script>/g, ''),
    events: {
      published: (event) => {
        events.push(event);
        return Promise.resolve();
      },
    },
  });
  return testbed;
}

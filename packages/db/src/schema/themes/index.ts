// Tables of the themes module (data model §3 and §8; storefront §12.4 and §13). The catalog is the
// platform's: each first-party theme and each version the platform has shipped, with its manifest
// and default templates, recorded when the API starts (P3.2.2). A store's themes are tenant data:
// its instances (the published one, drafts, and the editor's working copies), their templates and
// their revisions. Every tenant reference carries the store (data model §1.3). Timestamps have no
// database default: the writer sets them from its injected clock.
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { users } from '../identity/index.ts';
import { platformSchema } from '../schemas.ts';
import { organizations } from '../tenancy/index.ts';

export const THEME_STATUSES = ['available', 'retired'] as const;

export const THEME_VERSION_STATUSES = ['released', 'withdrawn'] as const;

export const THEME_SUBMISSION_STATUSES = [
  'waiting',
  'reviewing',
  'accepted',
  'returned',
  'replaced',
] as const;

export const THEME_INSTANCE_ROLES = ['published', 'draft'] as const;

export const THEME_REVISION_KINDS = ['publish', 'autosave', 'manual'] as const;

/** A theme of the catalog (THM-001). First-party themes are written by the API's registry sync. */
export const themes = platformSchema.table(
  'themes',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    slug: text().notNull().unique('themes_slug_key'),
    name: text().notNull(),
    author: text().notNull(),
    status: text({ enum: THEME_STATUSES }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  () => [
    check('themes_status_check', sql`status in ('available', 'retired')`),
    check('themes_slug_check', sql`slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
  ],
);

/**
 * A released version of a theme: its manifest (what documents are validated against) and the
 * default templates a store receives when it installs it. Never changed once written: a change of
 * a theme is a new version.
 */
export const themeVersions = platformSchema.table(
  'theme_versions',
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    themeId: uuid()
      .notNull()
      .references(() => themes.id),
    version: text().notNull(),
    major: integer().notNull(),
    manifest: jsonb().notNull(),
    /** A document for every template type and section group, by template key. */
    defaultTemplates: jsonb().notNull(),
    status: text({ enum: THEME_VERSION_STATUSES }).notNull(),
    releasedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('theme_versions_theme_id_version_key').on(table.themeId, table.version),
    check('theme_versions_status_check', sql`status in ('released', 'withdrawn')`),
    check('theme_versions_major_check', sql`major >= 0`),
    check('theme_versions_manifest_check', sql`jsonb_typeof(manifest) = 'object'`),
    check(
      'theme_versions_default_templates_check',
      sql`jsonb_typeof(default_templates) = 'object'`,
    ),
  ],
);

/**
 * A theme that a partner sent for review (P8.4.4; ADR-028), with its source. A decided one stays:
 * the next version is compared with the last accepted one. One of a name is under review at a time.
 */
export const themeSubmissions = platformSchema.table(
  'theme_submissions',
  {
    id: uuid().primaryKey(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id),
    slug: text().notNull(),
    name: text().notNull(),
    version: text().notNull(),
    manifest: jsonb().notNull(),
    /** The text of each file by its path. */
    files: jsonb().notNull(),
    status: text({ enum: THEME_SUBMISSION_STATUSES }).notNull(),
    assignedTo: uuid().references(() => users.id, { onDelete: 'set null' }),
    /** What the review says, for the partner. */
    note: text(),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('theme_submissions_one_open_per_slug_idx')
      .on(table.slug)
      .where(sql`status in ('waiting', 'reviewing')`),
    index('theme_submissions_status_created_at_idx').on(table.status, table.createdAt, table.id),
    index('theme_submissions_organization_id_idx').on(table.organizationId, table.createdAt),
    check(
      'theme_submissions_status_check',
      sql`status in ('waiting', 'reviewing', 'accepted', 'returned', 'replaced')`,
    ),
    check(
      'theme_submissions_decided_check',
      sql`(status in ('accepted', 'returned')) = (decided_at is not null and note is not null)`,
    ),
    check(
      'theme_submissions_documents_check',
      sql`jsonb_typeof(manifest) = 'object' and jsonb_typeof(files) = 'object'`,
    ),
  ],
);

/**
 * A theme installed in a store, pinned to a major version of it (storefront §13). Exactly one per
 * store is `published`. A working copy is a `draft` that the editor writes instead of the instance
 * it names in `working_copy_of`, at most one per instance; publishing copies it over that instance
 * and deletes it (storefront §12.4).
 */
export const themeInstances = tenantTable(
  'theme_instances',
  {
    themeId: uuid()
      .notNull()
      .references(() => themes.id),
    themeMajor: integer().notNull(),
    name: text().notNull(),
    role: text({ enum: THEME_INSTANCE_ROLES }).notNull(),
    workingCopyOf: uuid(),
    /** Overrides of the theme's global settings (THM-004); defaults apply to the rest. */
    settings: jsonb()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /**
     * Not read: custom CSS (THM-012) is the global setting `customCss`, so that it is saved, undone,
     * published and restored like the others. A later release drops the column.
     */
    customCss: text(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'theme_instances_working_copy_of_fk',
      columns: [table.storeId, table.workingCopyOf],
      foreignColumns: [table.storeId, table.id],
    }).onDelete('cascade'),
    uniqueIndex('theme_instances_one_published_per_store_idx')
      .on(table.storeId)
      .where(sql`role = 'published'`),
    uniqueIndex('theme_instances_one_working_copy_idx')
      .on(table.storeId, table.workingCopyOf)
      .where(sql`working_copy_of is not null`),
    // The library, in the order of creation.
    index('theme_instances_store_id_created_at_id_idx').on(
      table.storeId,
      table.createdAt,
      table.id,
    ),
    check('theme_instances_role_check', sql`role in ('published', 'draft')`),
    check(
      'theme_instances_working_copy_check',
      sql`working_copy_of is null or (role = 'draft' and working_copy_of <> id)`,
    ),
    check('theme_instances_settings_check', sql`jsonb_typeof(settings) = 'object'`),
    check('theme_instances_version_check', sql`version >= 1`),
    check('theme_instances_major_check', sql`theme_major >= 0`),
  ],
);

/** A template document of an instance (storefront §5): a page type, an alternate or a group. */
export const themeTemplates = tenantTable(
  'theme_templates',
  {
    themeInstanceId: uuid().notNull(),
    key: text().notNull(),
    document: jsonb().notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'theme_templates_theme_instance_fk',
      columns: [table.storeId, table.themeInstanceId],
      foreignColumns: [themeInstances.storeId, themeInstances.id],
    }).onDelete('cascade'),
    unique('theme_templates_store_id_theme_instance_id_key_key').on(
      table.storeId,
      table.themeInstanceId,
      table.key,
    ),
    check('theme_templates_document_check', sql`jsonb_typeof(document) = 'object'`),
    check('theme_templates_version_check', sql`version >= 1`),
  ],
);

/** A snapshot of an instance's settings and every template, taken at each publish (THM-008). */
export const themeRevisions = tenantTable(
  'theme_revisions',
  {
    themeInstanceId: uuid().notNull(),
    kind: text({ enum: THEME_REVISION_KINDS }).notNull(),
    label: text(),
    /** `{ settings, templates: { <key>: <document> } }`. */
    snapshot: jsonb().notNull(),
    /** The user who published or saved it; null for the system. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: 'theme_revisions_theme_instance_fk',
      columns: [table.storeId, table.themeInstanceId],
      foreignColumns: [themeInstances.storeId, themeInstances.id],
    }).onDelete('cascade'),
    // An instance's history, newest first (P5).
    index('theme_revisions_store_id_theme_instance_id_created_at_idx').on(
      table.storeId,
      table.themeInstanceId,
      table.createdAt,
    ),
    check('theme_revisions_kind_check', sql`kind in ('publish', 'autosave', 'manual')`),
    check('theme_revisions_snapshot_check', sql`jsonb_typeof(snapshot) = 'object'`),
  ],
);

/**
 * Sections kept under a name, to be put into any page of the store's themes (P5-WP11; THM-018).
 * Using one copies it, so nothing refers to a row.
 */
export const savedSections = tenantTable(
  'saved_sections',
  {
    name: text().notNull(),
    /** The theme they were made in, whose section types they name. */
    themeSlug: text().notNull(),
    /** Section instances as a template document holds them, in order. */
    sections: jsonb().notNull(),
    /** The user who saved it; users live in the control plane, so no foreign key. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex('saved_sections_store_id_name_key').on(table.storeId, sql`lower(${table.name})`),
    check('saved_sections_sections_check', sql`jsonb_typeof(sections) = 'array'`),
  ],
);

/**
 * A link that shows an instance with its unpublished changes to whoever has it (THM-011), until it
 * expires or is revoked.
 */
export const previewLinks = tenantTable(
  'preview_links',
  {
    themeInstanceId: uuid().notNull(),
    /** Hex SHA-256 of the 256-bit token in the link. */
    tokenHash: text().notNull(),
    /** The user who made it; null for the system. */
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'preview_links_theme_instance_fk',
      columns: [table.storeId, table.themeInstanceId],
      foreignColumns: [themeInstances.storeId, themeInstances.id],
    }).onDelete('cascade'),
    unique('preview_links_store_id_token_hash_key').on(table.storeId, table.tokenHash),
    index('preview_links_store_id_theme_instance_id_created_at_idx').on(
      table.storeId,
      table.themeInstanceId,
      table.createdAt,
    ),
    check('preview_links_token_hash_check', sql`token_hash ~ '^[0-9a-f]{64}$'`),
    check('preview_links_expires_at_check', sql`expires_at > created_at`),
  ],
);

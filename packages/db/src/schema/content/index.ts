// Tables of the content module (data model §8): navigation menus and their items (CNT-001), the
// store's policies (CNT-005), its pages (CNT-002), blogs and articles (CNT-003), redirects (CNT-004)
// and the messages of its contact form (CNT-006). Every reference between a store's rows is
// composite with `store_id` (data model §1.3). A link to a product, collection, page or blog names
// it by identifier without a foreign key: those rows belong to other modules, and a dangling link
// is left out when the menu is shown (storefront §5, rule 3). Timestamps have no database default:
// the writer sets them from its injected clock.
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
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';
import { citext } from '../columns.ts';
import { media } from '../media/index.ts';

export const MENU_LINK_TYPES = [
  'url',
  'home',
  'search',
  'collections',
  'product',
  'collection',
  'page',
  'blog',
] as const;

/** A navigation menu. `main-menu` and `footer` are created when a store is provisioned. */
export const menus = tenantTable(
  'menus',
  {
    handle: text().notNull(),
    title: text().notNull(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('menus_store_id_handle_key').on(table.storeId, table.handle),
    check('menus_version_check', sql`version >= 1`),
  ],
);

/**
 * An item of a menu: a title and a link, under its parent item or at the top. Items are replaced
 * together with their menu; the domain keeps them at most three levels deep and 200 per menu.
 */
export const menuItems = tenantTable(
  'menu_items',
  {
    menuId: uuid().notNull(),
    parentId: uuid(),
    /** The place among its siblings, from 0. */
    position: integer().notNull(),
    title: text().notNull(),
    linkType: text({ enum: MENU_LINK_TYPES }).notNull(),
    /** The product, collection, page or blog linked to. */
    linkId: uuid(),
    /** The address of a `url` link. */
    url: text(),
  },
  (table) => [
    foreignKey({
      name: 'menu_items_menu_fk',
      columns: [table.storeId, table.menuId],
      foreignColumns: [menus.storeId, menus.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'menu_items_parent_fk',
      columns: [table.storeId, table.parentId],
      foreignColumns: [table.storeId, table.id],
    }).onDelete('cascade'),
    // A menu's items, read together in their order.
    index('menu_items_store_id_menu_id_position_idx').on(
      table.storeId,
      table.menuId,
      table.position,
    ),
    // The children of an item, which go with it.
    index('menu_items_store_id_parent_id_idx').on(table.storeId, table.parentId),
    check('menu_items_position_check', sql`position >= 0`),
    check(
      'menu_items_link_type_check',
      sql`link_type in ('url', 'home', 'search', 'collections', 'product', 'collection', 'page', 'blog')`,
    ),
    check(
      'menu_items_link_check',
      sql`case
        when link_type = 'url' then url is not null and link_id is null
        when link_type in ('home', 'search', 'collections') then url is null and link_id is null
        else link_id is not null and url is null
      end`,
    ),
  ],
);

export const POLICY_TYPES = ['refund', 'privacy', 'terms', 'shipping'] as const;

/** A policy the merchant has saved; without text, it is not shown. */
export const policies = tenantTable(
  'policies',
  {
    type: text({ enum: POLICY_TYPES }).notNull(),
    /** Sanitized when written (security §6.1). */
    bodyHtml: text().notNull(),
    /** From 2: a policy nobody has saved is read as an empty one at version 1. */
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('policies_store_id_type_key').on(table.storeId, table.type),
    check('policies_type_check', sql`type in ('refund', 'privacy', 'terms', 'shipping')`),
    check('policies_version_check', sql`version >= 2`),
  ],
);

const documentColumns = {
  title: text().notNull(),
  /** Sanitized when written (security §6.1). */
  bodyHtml: text().notNull(),
  /** The alternate template it is shown with, such as `wide` for `page.wide`; null for the usual. */
  templateSuffix: text(),
  seoTitle: text(),
  seoDescription: text(),
  /** Shoppers see it from then on; null while it is hidden. */
  publishedAt: timestamp({ withTimezone: true }),
  version: integer().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull(),
};

/** A page of the store's own text, at `/pages/<handle>`. */
export const pages = tenantTable(
  'pages',
  { handle: citext().notNull(), ...documentColumns },
  (table) => [
    unique('pages_store_id_handle_key').on(table.storeId, table.handle),
    // The list's sorts (API design §6.1).
    index('pages_store_id_updated_at_id_idx').on(table.storeId, table.updatedAt, table.id),
    index('pages_store_id_title_id_idx').on(table.storeId, table.title, table.id),
    check('pages_version_check', sql`version >= 1`),
  ],
);

/** A blog, at `/blogs/<handle>`: a store may have several, such as news and recipes. */
export const blogs = tenantTable(
  'blogs',
  {
    handle: citext().notNull(),
    title: text().notNull(),
    templateSuffix: text(),
    seoTitle: text(),
    seoDescription: text(),
    version: integer().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('blogs_store_id_handle_key').on(table.storeId, table.handle),
    check('blogs_version_check', sql`version >= 1`),
  ],
);

/** An article of a blog, at `/blogs/<blog>/<handle>`, from its publication on. */
export const articles = tenantTable(
  'articles',
  {
    blogId: uuid().notNull(),
    handle: citext().notNull(),
    ...documentColumns,
    authorName: text(),
    /** Plain text for lists and feeds; without one, the start of the article stands for it. */
    excerpt: text(),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    imageMediaId: uuid(),
  },
  (table) => [
    foreignKey({
      name: 'articles_blog_fk',
      columns: [table.storeId, table.blogId],
      foreignColumns: [blogs.storeId, blogs.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'articles_image_media_fk',
      columns: [table.storeId, table.imageMediaId],
      foreignColumns: [media.storeId, media.id],
    }),
    unique('articles_store_id_blog_id_handle_key').on(table.storeId, table.blogId, table.handle),
    // What shoppers read: a blog's published articles, newest first.
    index('articles_store_id_blog_id_published_at_id_idx').on(
      table.storeId,
      table.blogId,
      table.publishedAt,
      table.id,
    ),
    index('articles_store_id_updated_at_id_idx').on(table.storeId, table.updatedAt, table.id),
    // Where a media file is used, when it is deleted (MED-003).
    index('articles_store_id_image_media_id_idx')
      .on(table.storeId, table.imageMediaId)
      .where(sql`image_media_id is not null`),
    check('articles_version_check', sql`version >= 1`),
  ],
);

export const REDIRECT_KINDS = ['auto', 'manual'] as const;

/**
 * Where an address that no longer exists leads. `auto` ones are made when a handle changes. An
 * address is a path as shoppers see it, decoded, in lower case and without a query.
 */
export const redirects = tenantTable(
  'redirects',
  {
    fromPath: text().notNull(),
    /** A path of the store, or an address of another site over HTTPS. */
    toPath: text().notNull(),
    kind: text({ enum: REDIRECT_KINDS }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('redirects_store_id_from_path_key').on(table.storeId, table.fromPath),
    // Those that lead to an address, when its handle changes again.
    index('redirects_store_id_to_path_idx').on(table.storeId, table.toPath),
    check('redirects_kind_check', sql`kind in ('auto', 'manual')`),
    check('redirects_from_path_check', sql`from_path like '/_%' and from_path <> to_path`),
  ],
);

export const FORM_KINDS = ['contact'] as const;

/** What a shopper sent with a form of the storefront, kept for 30 days (security §7). */
export const formSubmissions = tenantTable(
  'form_submissions',
  {
    form: text({ enum: FORM_KINDS }).notNull(),
    email: text().notNull(),
    /** `{ name, message }`. */
    payload: jsonb().notNull(),
    /** A keyed hash of the store and the address it came from: tells senders apart, names nobody. */
    ipHash: text(),
    createdAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    // How many came lately, and those to delete.
    index('form_submissions_store_id_created_at_idx').on(table.storeId, table.createdAt),
    check('form_submissions_form_check', sql`form in ('contact')`),
    check('form_submissions_payload_check', sql`jsonb_typeof(payload) = 'object'`),
  ],
);

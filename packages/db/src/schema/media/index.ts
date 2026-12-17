// Tables of the media module (data model §4; system architecture §12): the store's media records
// and its storage-usage counter. The files live in object storage under each record's
// `storage_key`; a row only describes one. Timestamps have no database default: the writer sets
// them from its injected clock (engineering standards §3).
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  doublePrecision,
  index,
  integer,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

import { tenantTable } from '../../tenant-table.ts';

export const MEDIA_KINDS = ['image', 'video', 'file'] as const;

/**
 * `pending` until the client confirms its upload, `processing` while the worker inspects the file,
 * then `ready` or `failed` (system architecture §12).
 */
export const MEDIA_STATUSES = ['pending', 'processing', 'ready', 'failed'] as const;

/** Why an upload was refused after inspection; set only on `failed` media. */
export const MEDIA_FAILURE_REASONS = [
  'missing',
  'too_large',
  'size_mismatch',
  'unsupported_type',
  'unreadable',
  'dimensions_too_large',
  'unsafe_svg',
] as const;

export const media = tenantTable(
  'media',
  {
    kind: text({ enum: MEDIA_KINDS }).notNull(),
    status: text({ enum: MEDIA_STATUSES }).notNull(),
    failureReason: text({ enum: MEDIA_FAILURE_REASONS }),
    /** `stores/{store_id}/media/{media_id}/original` in the media bucket. */
    storageKey: text().notNull(),
    /** As declared for the upload slot; the sniffed type once the file is ready. */
    mimeType: text().notNull(),
    /** As declared for the upload slot; the stored size once the file is ready. */
    byteSize: bigint({ mode: 'number' }).notNull(),
    width: integer(),
    height: integer(),
    alt: text(),
    focalX: doublePrecision(),
    focalY: doublePrecision(),
    /** SHA-256 of the stored file, hexadecimal; set once the file is ready. */
    checksum: text(),
    /**
     * An image's color on average, `#rrggbb`, shown in its place while it loads (P3.8.4); `null`
     * for other files, for an image transparent anywhere, and when the image service did not tell.
     */
    placeholderColor: text(),
    originalFilename: text().notNull(),
    version: integer().notNull().default(1),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
    /** Hidden from the library at once; the cleanup job removes the file and then the row. */
    deletedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique('media_store_id_storage_key_key').on(table.storeId, table.storageKey),
    // The library's sorts (API design §6.1): newest first, and by file name.
    index('media_store_id_created_at_id_idx')
      .on(table.storeId, table.createdAt, table.id)
      .where(sql`deleted_at is null`),
    index('media_store_id_original_filename_id_idx')
      .on(table.storeId, table.originalFilename, table.id)
      .where(sql`deleted_at is null`),
    // Imports reuse a ready image with the same content (P2-WP7).
    index('media_store_id_checksum_idx')
      .on(table.storeId, table.checksum)
      .where(sql`status = 'ready' and deleted_at is null`),
    // What the cleanup job looks for: deleted media, and uploads that never became ready.
    index('media_store_id_cleanup_idx')
      .on(table.storeId, table.updatedAt)
      .where(sql`deleted_at is not null or status <> 'ready'`),
    check('media_kind_check', sql`kind in ('image', 'video', 'file')`),
    check('media_status_check', sql`status in ('pending', 'processing', 'ready', 'failed')`),
    check(
      'media_failure_reason_check',
      sql`(status = 'failed') = (failure_reason is not null) and (failure_reason is null or failure_reason in ('missing', 'too_large', 'size_mismatch', 'unsupported_type', 'unreadable', 'dimensions_too_large', 'unsafe_svg'))`,
    ),
    check('media_byte_size_check', sql`byte_size >= 0`),
    check(
      'media_dimensions_check',
      sql`(width is null or width > 0) and (height is null or height > 0)`,
    ),
    check(
      'media_placeholder_color_check',
      sql`placeholder_color is null or placeholder_color ~ '^#[0-9a-f]{6}$'`,
    ),
    check(
      'media_focal_point_check',
      sql`(focal_x is null) = (focal_y is null) and (focal_x is null or (focal_x between 0 and 1 and focal_y between 0 and 1))`,
    ),
  ],
);

/** One row per store that has had ready media: what its files take up (MED-004 reads it in P7). */
export const mediaStorageUsage = tenantTable(
  'media_storage_usage',
  {
    byteSize: bigint({ mode: 'number' }).notNull().default(0),
    mediaCount: integer().notNull().default(0),
    updatedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    unique('media_storage_usage_store_id_key').on(table.storeId),
    check('media_storage_usage_counts_check', sql`byte_size >= 0 and media_count >= 0`),
  ],
);

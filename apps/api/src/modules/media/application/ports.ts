// The ports of the media module (system architecture §13): its repository, object storage
// (`ObjectStorage`), the image delivery service (`ImageTransformer`), and the probe and sanitizer
// that inspect a file. Use cases see only these; the adapters live in infrastructure/.
import type { AppError, Clock, IdGenerator, Result, Uuid } from '@sb/core';

import type { FailureReason, ProbeResult } from '../domain/upload-rules.ts';

type MediaStatus = 'pending' | 'processing' | 'ready' | 'failed';

interface FocalPoint {
  readonly x: number;
  readonly y: number;
}

export interface MediaRecord {
  readonly id: Uuid;
  readonly kind: 'image' | 'video' | 'file';
  readonly status: MediaStatus;
  readonly failureReason: FailureReason | null;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly alt: string | null;
  readonly focalPoint: FocalPoint | null;
  readonly checksum: string | null;
  /** `#rrggbb`, an image's color on average; `null` when not known. */
  readonly placeholderColor: string | null;
  readonly filename: string;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
}

export interface NewMedia {
  readonly id: Uuid;
  readonly storageKey: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly filename: string;
  readonly createdAt: Date;
}

type MediaSortField = 'createdAt' | 'filename';

export interface MediaListQuery {
  /** One more than the page, so that the caller knows whether another follows. */
  readonly limit: number;
  readonly sort: { readonly field: MediaSortField; readonly direction: 'asc' | 'desc' };
  /** The last item of the previous page: its sort value and identifier. */
  readonly after: { readonly value: Date | string; readonly id: Uuid } | null;
  /** Part of the file name or alternative text, any case. */
  readonly search: string | null;
  readonly status: MediaStatus | null;
}

/** What inspection found in a file that may be shown. */
export interface ReadyFacts {
  readonly mimeType: string;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
  readonly checksum: string;
  readonly placeholderColor: string | null;
}

export interface MediaChanges {
  readonly alt?: string | null;
  readonly focalPoint?: FocalPoint | null;
}

/**
 * The media of the current unit's store. Deleted media are invisible to every method but the
 * cleanup's. The storage-usage counter changes in the same transaction as the record.
 */
export interface MediaRepository {
  insert(media: NewMedia): Promise<MediaRecord>;
  find(id: Uuid): Promise<MediaRecord | null>;
  /**
   * The record, locked until the unit ends (`FOR UPDATE`): another module attaching it waits, and
   * then sees it deleted.
   */
  lock(id: Uuid): Promise<MediaRecord | null>;
  /** The records of `ids` that are not deleted, in no particular order. */
  findMany(ids: readonly Uuid[]): Promise<readonly MediaRecord[]>;
  /**
   * The ready images of `ids`, locked against deletion until the unit ends (`FOR SHARE`), so that
   * another module can refer to them.
   */
  lockReady(ids: readonly Uuid[]): Promise<readonly MediaRecord[]>;
  list(query: MediaListQuery): Promise<readonly MediaRecord[]>;
  /** The ready, visible media after `after`, in the order of their identifiers. */
  readyAfter(after: Uuid | null, limit: number): Promise<readonly MediaRecord[]>;
  /** The ready, visible media whose file has this SHA-256; the oldest when several do. */
  findReadyByChecksum(checksum: string): Promise<MediaRecord | null>;
  /** `pending` → `processing`; `null` when the record is not pending. */
  startProcessing(id: Uuid, now: Date): Promise<MediaRecord | null>;
  /** `processing` → `ready`, counting the file in the store's usage; false when not processing. */
  finishReady(id: Uuid, facts: ReadyFacts, now: Date): Promise<boolean>;
  /** `processing` → `failed`; false when not processing. */
  finishFailed(id: Uuid, reason: FailureReason, now: Date): Promise<boolean>;
  /** The record after the change, or `null` when its version is no longer `expectedVersion`. */
  update(
    id: Uuid,
    changes: MediaChanges,
    expectedVersion: number,
    now: Date,
  ): Promise<MediaRecord | null>;
  /** Hides the record and releases its usage; false when its version is not `expectedVersion`. */
  softDelete(id: Uuid, expectedVersion: number, now: Date): Promise<boolean>;
  /** Records the cleanup may have to act on, deleted ones included, oldest change first. */
  cleanupCandidates(limit: number): Promise<readonly MediaRecord[]>;
  /** Bytes of ready media, and of uploads under way, which count before they are ready. */
  usedBytes(): Promise<number>;
  /** Deletes the rows for good, once their files are gone. */
  removeAll(ids: readonly Uuid[]): Promise<void>;
}

/** Where a browser puts a file: a pre-signed URL and the headers it was signed with. */
export interface UploadTarget {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
}

/** `ObjectStorage`: the private media bucket. */
export interface ObjectStorage {
  /** A URL that accepts exactly this type and size at `key` until it expires; signed locally. */
  uploadTarget(
    key: string,
    contentType: string,
    byteSize: number,
    expiresInSeconds: number,
  ): Promise<UploadTarget>;
  /** The object's bytes, at most `maxBytes + 1` (one more tells it is too large); `null` if absent. */
  read(key: string, maxBytes: number): Promise<Uint8Array | null>;
  write(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Deletes the objects; one that is already gone is no error. */
  remove(keys: readonly string[]): Promise<void>;
}

/** How a rendition is cut: at the image's aspect ratio, or a crop around a focal point. */
export type Transform =
  | { readonly kind: 'fit'; readonly width: number }
  | {
      readonly kind: 'crop';
      readonly width: number;
      readonly height: number;
      readonly focalPoint: FocalPoint | null;
    };

/** `ImageTransformer`: signed delivery URLs of an original's renditions. */
export interface ImageTransformer {
  url(storageKey: string, transform: Transform): string;
}

/** Reads an image's format and dimensions from its header. */
export interface ImageProbe {
  probe(bytes: Uint8Array): ProbeResult;
}

/** Makes an SVG document safe to render; `null` when nothing safe is left of it. */
export interface SvgSanitizer {
  sanitize(svg: string): string | null;
}

/**
 * How many places show a media file (products, collections, themes…), in the current unit's store.
 * The modules that refer to media answer it; until they exist nothing does (P2-WP2 adds products).
 */
export interface MediaReferences {
  usesOf(mediaId: Uuid): Promise<number>;
  /** Removes every reference to the media, in the current unit: it is being deleted. */
  release(mediaId: Uuid): Promise<void>;
}

/** Asks the worker to inspect a file, once the current unit has committed. */
export interface InspectionRequests {
  request(mediaId: Uuid): Promise<void>;
}

/** Runs one step in a unit of work of the job's store; see `SteppedTenantJobProcessor`. */
export type InStore = <T>(fn: () => Promise<T>) => Promise<T>;

/** `ImageColorSampler`: an image's color on average, which pages show while it loads. */
export interface ImageColorSampler {
  /** `#rrggbb`; `null` for an image that is transparent anywhere, or when it cannot be told. */
  averageColor(storageKey: string): Promise<string | null>;
}

/** The plan's room for media (`storage.max_bytes`; MED-004). */
interface StorageLimits {
  allowsMore(storeId: Uuid, usedBytes: number, adding: number): Promise<Result<void, AppError>>;
}

export interface MediaDependencies {
  readonly limits: StorageLimits;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /** The repository of the open unit's store; outside a unit it throws. */
  readonly media: () => MediaRepository;
  readonly storage: ObjectStorage;
  readonly images: ImageTransformer;
  readonly colors: ImageColorSampler;
  readonly probe: ImageProbe;
  readonly sanitizer: SvgSanitizer;
  readonly references: MediaReferences;
  readonly inspections: InspectionRequests;
}

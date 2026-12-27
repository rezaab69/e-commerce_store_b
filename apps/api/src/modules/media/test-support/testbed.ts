// In-memory adapters of the media ports, for the use-case unit tests (testing strategy §7). The
// probe and the SVG sanitizer are the real ones: inspection is tested on real bytes. Atomicity,
// constraints and row-level security are proven by the integration tests against PostgreSQL.
import {
  appError,
  createUuidV7Generator,
  err,
  type ManualClock,
  manualClock,
  ok,
  type Uuid,
} from '@sb/core';

import type {
  ImageTransformer,
  InStore,
  MediaChanges,
  MediaDependencies,
  MediaListQuery,
  MediaRecord,
  MediaRepository,
  NewMedia,
  ObjectStorage,
  ReadyFacts,
  Transform,
  UploadTarget,
} from '../application/ports.ts';
import type { FailureReason } from '../domain/upload-rules.ts';
import { DomPurifySvgSanitizer } from '../infrastructure/dompurify-svg-sanitizer.ts';
import { ImageSizeProbe } from '../infrastructure/image-size-probe.ts';

class InMemoryMediaRepository implements MediaRepository {
  readonly rows = new Map<Uuid, MediaRecord>();
  usage = { byteSize: 0, mediaCount: 0 };

  insert(media: NewMedia): Promise<MediaRecord> {
    const record: MediaRecord = {
      id: media.id,
      kind: 'image',
      status: 'pending',
      failureReason: null,
      storageKey: media.storageKey,
      mimeType: media.mimeType,
      byteSize: media.byteSize,
      width: null,
      height: null,
      alt: null,
      focalPoint: null,
      checksum: null,
      placeholderColor: null,
      filename: media.filename,
      version: 1,
      createdAt: media.createdAt,
      updatedAt: media.createdAt,
      deletedAt: null,
    };
    this.rows.set(record.id, record);
    return Promise.resolve(record);
  }

  find(id: Uuid): Promise<MediaRecord | null> {
    const row = this.rows.get(id);
    return Promise.resolve(row?.deletedAt === null ? row : null);
  }

  lock(id: Uuid): Promise<MediaRecord | null> {
    return this.find(id);
  }

  usedBytes(): Promise<number> {
    const underWay = [...this.rows.values()].filter(
      ({ status, deletedAt }) =>
        deletedAt === null && (status === 'pending' || status === 'processing'),
    );
    return Promise.resolve(
      underWay.reduce((sum, { byteSize }) => sum + byteSize, this.usage.byteSize),
    );
  }

  findMany(ids: readonly Uuid[]): Promise<readonly MediaRecord[]> {
    return Promise.resolve(
      ids.flatMap((id) => {
        const row = this.rows.get(id);
        return row?.deletedAt === null ? [row] : [];
      }),
    );
  }

  lockReady(ids: readonly Uuid[]): Promise<readonly MediaRecord[]> {
    return Promise.resolve(
      [...new Set(ids)].flatMap((id) => {
        const row = this.rows.get(id);
        return row?.deletedAt === null && row.status === 'ready' ? [row] : [];
      }),
    );
  }

  list(query: MediaListQuery): Promise<readonly MediaRecord[]> {
    const { field, direction } = query.sort;
    const keyOf = (row: MediaRecord): string =>
      field === 'createdAt' ? row.createdAt.toISOString() : row.filename;
    const sign = direction === 'asc' ? 1 : -1;
    const compare = (a: MediaRecord, b: MediaRecord): number =>
      sign * (keyOf(a).localeCompare(keyOf(b)) || a.id.localeCompare(b.id));
    const search = query.search?.toLowerCase() ?? null;
    const after = query.after;
    const rows = [...this.rows.values()]
      .filter((row) => row.deletedAt === null)
      .filter((row) => query.status === null || row.status === query.status)
      .filter(
        (row) =>
          search === null ||
          row.filename.toLowerCase().includes(search) ||
          (row.alt ?? '').toLowerCase().includes(search),
      )
      .filter((row) => {
        if (after === null) return true;
        const value = after.value instanceof Date ? after.value.toISOString() : after.value;
        const order = keyOf(row).localeCompare(value) || row.id.localeCompare(after.id);
        return sign * order > 0;
      })
      .sort(compare)
      .slice(0, query.limit);
    return Promise.resolve(rows);
  }

  readyAfter(after: Uuid | null, limit: number): Promise<readonly MediaRecord[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(({ deletedAt, status }) => deletedAt === null && status === 'ready')
        .filter(({ id }) => after === null || id > after)
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, limit),
    );
  }

  findReadyByChecksum(checksum: string): Promise<MediaRecord | null> {
    const found = [...this.rows.values()]
      .filter(
        (row) => row.deletedAt === null && row.status === 'ready' && row.checksum === checksum,
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
    return Promise.resolve(found[0] ?? null);
  }

  startProcessing(id: Uuid, now: Date): Promise<MediaRecord | null> {
    return Promise.resolve(
      this.#change(id, (row) => row.status === 'pending', { status: 'processing' }, now),
    );
  }

  finishReady(id: Uuid, facts: ReadyFacts, now: Date): Promise<boolean> {
    const changed = this.#change(
      id,
      (row) => row.status === 'processing',
      { status: 'ready', ...facts },
      now,
    );
    if (changed !== null) {
      this.usage = {
        byteSize: this.usage.byteSize + facts.byteSize,
        mediaCount: this.usage.mediaCount + 1,
      };
    }
    return Promise.resolve(changed !== null);
  }

  finishFailed(id: Uuid, reason: FailureReason, now: Date): Promise<boolean> {
    const changed = this.#change(
      id,
      (row) => row.status === 'processing',
      { status: 'failed', failureReason: reason },
      now,
    );
    return Promise.resolve(changed !== null);
  }

  update(
    id: Uuid,
    changes: MediaChanges,
    expectedVersion: number,
    now: Date,
  ): Promise<MediaRecord | null> {
    return Promise.resolve(
      this.#change(id, (row) => row.version === expectedVersion, { ...changes }, now),
    );
  }

  softDelete(id: Uuid, expectedVersion: number, now: Date): Promise<boolean> {
    const before = this.rows.get(id);
    const changed = this.#change(
      id,
      (row) => row.version === expectedVersion,
      { deletedAt: now },
      now,
    );
    if (changed !== null && before?.status === 'ready') {
      this.usage = {
        byteSize: this.usage.byteSize - before.byteSize,
        mediaCount: this.usage.mediaCount - 1,
      };
    }
    return Promise.resolve(changed !== null);
  }

  cleanupCandidates(limit: number): Promise<readonly MediaRecord[]> {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => row.deletedAt !== null || row.status !== 'ready')
        .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())
        .slice(0, limit),
    );
  }

  removeAll(ids: readonly Uuid[]): Promise<void> {
    for (const id of ids) this.rows.delete(id);
    return Promise.resolve();
  }

  /** Changes a visible row that passes `when`, moving its version, as the SQL does. */
  #change(
    id: Uuid,
    when: (row: MediaRecord) => boolean,
    changes: Partial<MediaRecord>,
    now: Date,
  ): MediaRecord | null {
    const row = this.rows.get(id);
    if (row?.deletedAt !== null || !when(row)) return null;
    const next: MediaRecord = { ...row, ...changes, version: row.version + 1, updatedAt: now };
    this.rows.set(id, next);
    return next;
  }
}

class InMemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  readonly removed: string[] = [];

  uploadTarget(key: string, contentType: string, byteSize: number): Promise<UploadTarget> {
    return Promise.resolve({
      url: `https://storage.test/media/${key}?signed-for=${contentType}:${String(byteSize)}`,
      headers: { 'Content-Type': contentType },
    });
  }

  /** What a browser's PUT to the upload URL would store. */
  put(key: string, bytes: Uint8Array, contentType = 'application/octet-stream'): void {
    this.objects.set(key, { bytes, contentType });
  }

  read(key: string, maxBytes: number): Promise<Uint8Array | null> {
    const object = this.objects.get(key);
    return Promise.resolve(object === undefined ? null : object.bytes.subarray(0, maxBytes + 1));
  }

  write(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    this.objects.set(key, { bytes, contentType });
    return Promise.resolve();
  }

  remove(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      this.objects.delete(key);
      this.removed.push(key);
    }
    return Promise.resolve();
  }
}

/** Readable URLs: what was asked for, unsigned. */
const describingTransformer: ImageTransformer = {
  url: (storageKey: string, transform: Transform) =>
    transform.kind === 'fit'
      ? `https://img.test/fit/${String(transform.width)}/${storageKey}`
      : `https://img.test/crop/${String(transform.width)}x${String(transform.height)}/` +
        `${transform.focalPoint === null ? 'centre' : `${String(transform.focalPoint.x)},${String(transform.focalPoint.y)}`}/${storageKey}`,
};

export interface MediaTestbed {
  readonly deps: MediaDependencies;
  readonly clock: ManualClock;
  readonly repository: InMemoryMediaRepository;
  readonly storage: InMemoryObjectStorage;
  /** Media whose inspection was asked for, in order. */
  readonly inspections: Uuid[];
  /** The plan's room for media. */
  readonly plan: { bytes: number };
  /** How many uses the references report for each media. */
  readonly uses: Map<Uuid, number>;
  /** Media whose references were released, in order. */
  readonly released: Uuid[];
  /** What the image service tells of every stored image's color. */
  readonly sampledColor: { value: string | null };
  /** Runs a step as a unit of work would; here, with nothing around it. */
  readonly inStore: InStore;
}

export const TEST_STORE = '0193a9c4-1a2b-7c3d-8e4f-5a6b7c8d9e0f' as Uuid;

export function mediaTestbed(): MediaTestbed {
  const clock = manualClock(new Date('2026-12-08T10:00:00.000Z'));
  const repository = new InMemoryMediaRepository();
  const storage = new InMemoryObjectStorage();
  const inspections: Uuid[] = [];
  const plan = { bytes: Number.MAX_SAFE_INTEGER };
  const uses = new Map<Uuid, number>();
  const released: Uuid[] = [];
  const sampledColor: { value: string | null } = { value: '#7f6a55' };
  return {
    sampledColor,
    clock,
    repository,
    storage,
    inspections,
    uses,
    released,
    inStore: (fn) => fn(),
    plan,
    deps: {
      clock,
      limits: {
        allowsMore: (_storeId, used, adding) =>
          Promise.resolve(
            used + adding <= plan.bytes
              ? ok(undefined)
              : err(appError('plan_limit_exceeded', 'The plan has no more room.')),
          ),
      },
      ids: createUuidV7Generator(),
      media: () => repository,
      storage,
      images: describingTransformer,
      // The image service's answer for every stored image; a test sets another.
      colors: { averageColor: () => Promise.resolve(sampledColor.value) },
      probe: new ImageSizeProbe(),
      sanitizer: new DomPurifySvgSanitizer(),
      references: {
        usesOf: (id) => Promise.resolve(uses.get(id) ?? 0),
        release: (id) => {
          released.push(id);
          uses.delete(id);
          return Promise.resolve();
        },
      },
      inspections: {
        request: (id) => {
          inspections.push(id);
          return Promise.resolve();
        },
      },
    },
  };
}

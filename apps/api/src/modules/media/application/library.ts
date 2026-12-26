// The media library's use cases (MED-001, MED-003; API design §10.2). They run in the store's unit
// of work, which the tenant interceptor opened after checking `media:read` or `media:write`; none
// calls the network: signing an upload URL and a delivery URL happens in the process.
import {
  type AppError,
  appError,
  notFoundError,
  ok,
  type Result,
  type Uuid,
  validationError,
} from '@sb/core';

import {
  cleanFilename,
  storageKeyOf,
  UPLOAD_SLOT_SECONDS,
  uploadIssues,
} from '../domain/upload-rules.ts';
import type {
  MediaChanges,
  MediaDependencies,
  MediaListQuery,
  MediaRecord,
  UploadTarget,
} from './ports.ts';
import { mediaView, type MediaView } from './views.ts';

const MEDIA_NOT_FOUND = notFoundError('Media');

export interface UploadRequest {
  readonly filename: string;
  readonly contentType: string;
  readonly byteSize: number;
}

export interface UploadSlot {
  readonly media: MediaView;
  readonly upload: UploadTarget & { readonly expiresAt: Date };
}

/** `conflict`: the media changed since the version the caller read; `current` is how it is. */
export type MediaUpdate =
  | { readonly kind: 'updated'; readonly media: MediaView }
  | { readonly kind: 'conflict'; readonly current: MediaView };

export type MediaDeletion =
  { readonly kind: 'deleted' } | { readonly kind: 'conflict'; readonly current: MediaView };

abstract class MediaUseCase {
  protected readonly deps: MediaDependencies;

  constructor(deps: MediaDependencies) {
    this.deps = deps;
  }

  protected view(record: MediaRecord): MediaView {
    return mediaView(record, this.deps.images);
  }
}

export class CreateUpload extends MediaUseCase {
  /** A `pending` record and the pre-signed URL its file goes to. */
  async execute(storeId: Uuid, request: UploadRequest): Promise<Result<UploadSlot, AppError>> {
    const issues = uploadIssues(request);
    if (issues.length > 0) return { ok: false, error: validationError(issues) };
    const allowed = await this.deps.limits.allowsMore(
      storeId,
      await this.deps.media().usedBytes(),
      request.byteSize,
    );
    if (!allowed.ok) return allowed;
    const now = this.deps.clock.now();
    const id = this.deps.ids.next();
    const storageKey = storageKeyOf(storeId, id);
    const record = await this.deps.media().insert({
      id,
      storageKey,
      mimeType: request.contentType,
      byteSize: request.byteSize,
      filename: cleanFilename(request.filename),
      createdAt: now,
    });
    const target = await this.deps.storage.uploadTarget(
      storageKey,
      request.contentType,
      request.byteSize,
      UPLOAD_SLOT_SECONDS,
    );
    return ok({
      media: this.view(record),
      upload: { ...target, expiresAt: new Date(now.getTime() + UPLOAD_SLOT_SECONDS * 1_000) },
    });
  }
}

export class CompleteUpload extends MediaUseCase {
  /**
   * Hands a pending upload to inspection, which the worker runs once this unit commits. Media in
   * any other state is returned as it is, so that a retried confirmation changes nothing.
   */
  async execute(mediaId: Uuid): Promise<Result<MediaView, AppError>> {
    const repository = this.deps.media();
    const record = await repository.find(mediaId);
    if (record === null) return { ok: false, error: MEDIA_NOT_FOUND };
    if (record.status !== 'pending') return ok(this.view(record));
    const processing = await repository.startProcessing(mediaId, this.deps.clock.now());
    if (processing === null) {
      // Another confirmation won the race; it asked for the inspection.
      const current = await repository.find(mediaId);
      return current === null ? { ok: false, error: MEDIA_NOT_FOUND } : ok(this.view(current));
    }
    await this.deps.inspections.request(mediaId);
    return ok(this.view(processing));
  }
}

export class ListMedia extends MediaUseCase {
  async execute(query: MediaListQuery): Promise<readonly MediaView[]> {
    const records = await this.deps.media().list(query);
    return records.map((record) => this.view(record));
  }
}

export class GetMedia extends MediaUseCase {
  async execute(mediaId: Uuid): Promise<Result<MediaView, AppError>> {
    const record = await this.deps.media().find(mediaId);
    return record === null ? { ok: false, error: MEDIA_NOT_FOUND } : ok(this.view(record));
  }
}

export class UpdateMedia extends MediaUseCase {
  /** Behind `media:write`. Changes only the description: alternative text and focal point. */
  async execute(
    mediaId: Uuid,
    expectedVersion: number,
    changes: MediaChanges,
  ): Promise<Result<MediaUpdate, AppError>> {
    const repository = this.deps.media();
    const current = await repository.find(mediaId);
    if (current === null) return { ok: false, error: MEDIA_NOT_FOUND };
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: this.view(current) });
    }
    const { alt } = changes;
    const normalized: MediaChanges = {
      // An empty description is no description.
      ...(alt === undefined ? {} : { alt: alt === '' ? null : alt }),
      ...(changes.focalPoint === undefined ? {} : { focalPoint: changes.focalPoint }),
    };
    const updated = await repository.update(
      mediaId,
      normalized,
      expectedVersion,
      this.deps.clock.now(),
    );
    if (updated !== null) return ok({ kind: 'updated', media: this.view(updated) });
    const latest = await repository.find(mediaId);
    return latest === null
      ? { ok: false, error: MEDIA_NOT_FOUND }
      : ok({ kind: 'conflict', current: this.view(latest) });
  }
}

export class DeleteMedia extends MediaUseCase {
  /**
   * Hides the media at once; the cleanup job removes its file. Media in use is deleted only when
   * the caller confirmed it (MED-003): otherwise 409 with the number of uses.
   */
  async execute(
    mediaId: Uuid,
    expectedVersion: number,
    confirmed: boolean,
  ): Promise<Result<MediaDeletion, AppError>> {
    const repository = this.deps.media();
    // Locked first: a product attaching the media now waits, then finds it deleted; one that
    // attached it before is counted below.
    const current = await repository.lock(mediaId);
    if (current === null) return { ok: false, error: MEDIA_NOT_FOUND };
    if (current.version !== expectedVersion) {
      return ok({ kind: 'conflict', current: this.view(current) });
    }
    const uses = await this.deps.references.usesOf(mediaId);
    if (uses > 0 && !confirmed) {
      return {
        ok: false,
        error: appError('conflict', 'This media is in use. Confirm to delete it anyway.', {
          meta: { reason: 'in_use', uses },
        }),
      };
    }
    // Whatever refers to the media lets go of it in this unit, deleted products included, so
    // that the cleanup can remove the row.
    await this.deps.references.release(mediaId);
    if (await repository.softDelete(mediaId, expectedVersion, this.deps.clock.now())) {
      return ok({ kind: 'deleted' });
    }
    const latest = await repository.find(mediaId);
    return latest === null
      ? { ok: false, error: MEDIA_NOT_FOUND }
      : ok({ kind: 'conflict', current: this.view(latest) });
  }
}

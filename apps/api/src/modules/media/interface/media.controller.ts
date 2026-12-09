// The media library in the Admin API (API design §10.2; MED-001 to MED-003). The tenant interceptor
// admits the caller to the store, checks `media:read` or `media:write` and opens the store's unit of
// work (P1.3.1, P1.4.2); `If-Match` arrives as `expectedVersion` (API design §6.2).
import { Controller, Inject } from '@nestjs/common';
import {
  completeMediaUpload,
  createMediaUpload,
  deleteMedia,
  getMedia,
  listMedia,
  type RouteInput,
  type RouteReplyBody,
  updateMedia,
} from '@sb/contracts';
import { decodeTypeId, encodeTypeId, ID_PREFIXES, notFoundError, type Uuid } from '@sb/core';
import { z } from 'zod';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { versionConflict } from '../../../runtime/http/concurrency.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { decodeCursor, pageOf } from '../../../runtime/http/pagination.ts';
import { AppErrorException, orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import type { MediaUseCases } from '../application/use-cases.ts';
import type { MediaView } from '../application/views.ts';
import { MEDIA_USE_CASES } from '../media.tokens.ts';

type MediaBody = RouteReplyBody<typeof getMedia, 200>;

/** The positions a cursor carries, per sort field: the sort value, then the identifier. */
const POSITIONS = {
  createdAt: z.tuple([z.iso.datetime(), z.uuid()]),
  filename: z.tuple([z.string(), z.uuid()]),
};

function mediaIdOf(id: string): Uuid {
  const decoded = decodeTypeId(ID_PREFIXES.media, id);
  if (!decoded.ok) throw new AppErrorException(notFoundError('Media'));
  return decoded.value;
}

function mediaBody(media: MediaView): MediaBody {
  return {
    id: encodeTypeId(ID_PREFIXES.media, media.id),
    kind: media.kind,
    status: media.status,
    failureReason: media.failureReason,
    filename: media.filename,
    mimeType: media.mimeType,
    byteSize: media.byteSize,
    width: media.width,
    height: media.height,
    alt: media.alt,
    focalPoint: media.focalPoint === null ? null : { ...media.focalPoint },
    image:
      media.image === null
        ? null
        : {
            thumbnailUrl: media.image.thumbnailUrl,
            sizes: media.image.sizes.map((size) => ({ ...size })),
          },
    createdAt: media.createdAt.toISOString(),
    updatedAt: media.updatedAt.toISOString(),
    version: media.version,
  };
}

@Controller()
export class MediaController {
  readonly #useCases: MediaUseCases;

  constructor(@Inject(MEDIA_USE_CASES) useCases: MediaUseCases) {
    this.#useCases = useCases;
  }

  @Endpoint(createMediaUpload)
  async createMediaUpload(
    @CurrentStore() store: StoreContext,
    @ContractInput() { body }: RouteInput<typeof createMediaUpload>,
  ): Promise<RouteReplyBody<typeof createMediaUpload, 201>> {
    const slot = orProblem(await this.#useCases.createUpload.execute(store.storeId, body));
    noteAudit({ filename: slot.media.filename, contentType: body.contentType });
    return {
      media: mediaBody(slot.media),
      upload: {
        method: 'PUT',
        url: slot.upload.url,
        headers: { ...slot.upload.headers },
        expiresAt: slot.upload.expiresAt.toISOString(),
      },
    };
  }

  @Endpoint(completeMediaUpload)
  async completeMediaUpload(
    @ContractInput() { params }: RouteInput<typeof completeMediaUpload>,
  ): Promise<MediaBody> {
    const media = orProblem(await this.#useCases.completeUpload.execute(mediaIdOf(params.mediaId)));
    return mediaBody(media);
  }

  @Endpoint(listMedia)
  async listMedia(
    @ContractInput() { query }: RouteInput<typeof listMedia>,
  ): Promise<RouteReplyBody<typeof listMedia, 200>> {
    const { field, direction } = query.sort;
    const sortKey = `${field}:${direction}`;
    const after = orProblem(decodeCursor(query.cursor, sortKey, POSITIONS[field]));
    const media = await this.#useCases.listMedia.execute({
      // One more than the page: it tells whether there is a next one.
      limit: query.limit + 1,
      sort: query.sort,
      after:
        after === null
          ? null
          : {
              value: field === 'createdAt' ? new Date(after[0]) : after[0],
              // Verified boundary: the cursor's schema checked that the identifier is a UUID.
              id: after[1] as Uuid,
            },
      search: query.q ?? null,
      status: query.status ?? null,
    });
    const listed = pageOf(media, query.limit, sortKey, (item) => [
      field === 'createdAt' ? item.createdAt.toISOString() : item.filename,
      item.id,
    ]);
    return { data: listed.data.map(mediaBody), page: listed.page };
  }

  @Endpoint(getMedia)
  async getMedia(@ContractInput() { params }: RouteInput<typeof getMedia>): Promise<MediaBody> {
    return mediaBody(orProblem(await this.#useCases.getMedia.execute(mediaIdOf(params.mediaId))));
  }

  @Endpoint(updateMedia)
  async updateMedia(
    @ContractInput() { params, body, expectedVersion }: RouteInput<typeof updateMedia>,
  ): Promise<MediaBody> {
    const outcome = orProblem(
      await this.#useCases.updateMedia.execute(mediaIdOf(params.mediaId), expectedVersion, {
        ...(body.alt === undefined ? {} : { alt: body.alt }),
        ...(body.focalPoint === undefined ? {} : { focalPoint: body.focalPoint }),
      }),
    );
    if (outcome.kind === 'conflict') versionConflict(mediaBody(outcome.current));
    return mediaBody(outcome.media);
  }

  @Endpoint(deleteMedia)
  async deleteMedia(
    @ContractInput() { params, query, expectedVersion }: RouteInput<typeof deleteMedia>,
  ): Promise<void> {
    const outcome = orProblem(
      await this.#useCases.deleteMedia.execute(
        mediaIdOf(params.mediaId),
        expectedVersion,
        query.confirm,
      ),
    );
    if (outcome.kind === 'conflict') versionConflict(mediaBody(outcome.current));
  }
}

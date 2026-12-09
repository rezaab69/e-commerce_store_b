// The media library in the Admin API (API design §10.2; MED-001 to MED-003). An upload never goes
// through the API (§6.2): the client asks for an upload slot, puts the file straight into object
// storage with the slot's pre-signed URL and headers, then confirms. The worker inspects the file
// (real type, dimensions, SVG sanitized) and marks the media `ready` or `failed`; the client reads
// the outcome with `getMedia` (system architecture §12). Images are delivered only through signed
// transformation URLs; originals are never public (security §6.4).
import { z } from 'zod';

import { typeIdSchema } from './ids.ts';
import { listOf, pageQuery, searchParam, sortParam } from './list.ts';
import { Problem, versionConflictOf } from './problem.ts';
import { defineRoute } from './route.ts';
import { StoreId } from './tenancy.ts';

const tags = ['Media'];

const Timestamp = z.iso.datetime({ offset: false, precision: 3 });

export const MediaId = typeIdSchema('media');

/** The types an upload slot accepts: raster images and SVG (MED-001). */
export const MEDIA_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
] as const;

export type MediaContentType = (typeof MEDIA_CONTENT_TYPES)[number];

/** The largest file an upload slot accepts: 20 MiB. */
export const MEDIA_MAX_BYTES = 20 * 1024 * 1024;

/** The largest SVG: 2 MiB, since an SVG is parsed and rewritten when it is sanitized. */
export const MEDIA_SVG_MAX_BYTES = 2 * 1024 * 1024;

/** The most pixels an image may have: 50 megapixels, imgproxy's own source limit. */
export const MEDIA_MAX_PIXELS = 50_000_000;

/** The longest side an image may have, in pixels. */
export const MEDIA_MAX_SIDE = 16_384;

export const MEDIA_FILENAME_MAX_LENGTH = 255;

export const MEDIA_ALT_MAX_LENGTH = 512;

export const MEDIA_KINDS = ['image', 'video', 'file'] as const;

export const MEDIA_STATUSES = ['pending', 'processing', 'ready', 'failed'] as const;

export const MEDIA_FAILURE_REASONS = [
  'missing',
  'too_large',
  'size_mismatch',
  'unsupported_type',
  'unreadable',
  'dimensions_too_large',
  'unsafe_svg',
] as const;

export type MediaFailureReason = (typeof MEDIA_FAILURE_REASONS)[number];

export const FocalPoint = z
  .object({
    x: z.number().min(0).max(1).meta({ description: 'From the left edge (0) to the right (1).' }),
    y: z.number().min(0).max(1).meta({ description: 'From the top edge (0) to the bottom (1).' }),
  })
  .meta({
    id: 'FocalPoint',
    description: 'The point crops keep in view, relative to the image’s width and height.',
  });

export const MediaImage = z
  .object({
    thumbnailUrl: z.url().meta({
      description: 'A square crop around the focal point, 320 pixels, for grids and pickers.',
    }),
    sizes: z
      .array(z.object({ width: z.int().positive(), url: z.url() }))
      .min(1)
      .meta({
        description:
          'The image at its own aspect ratio in several widths, no wider than the original: a ' +
          '`srcset`. WebP, from the image domain; the URLs do not expire.',
      }),
  })
  .meta({ id: 'MediaImage', description: 'Signed delivery URLs of a ready image (MED-002).' });

export const Media = z
  .object({
    id: MediaId,
    kind: z.enum(MEDIA_KINDS).meta({ description: 'Only `image` so far.' }),
    status: z.enum(MEDIA_STATUSES).meta({
      description:
        '`pending` until the upload is confirmed, `processing` while it is inspected, then ' +
        '`ready` or `failed`.',
    }),
    failureReason: z
      .enum(MEDIA_FAILURE_REASONS)
      .nullable()
      .meta({
        description:
          'Why inspection refused the file; `null` unless `failed`. `missing`: nothing was ' +
          'uploaded; `too_large` or `size_mismatch`: not the size declared or allowed; ' +
          '`unsupported_type` or `unreadable`: not an image of an accepted type; ' +
          '`dimensions_too_large`: more pixels than allowed; `unsafe_svg`: an SVG that cannot be ' +
          'made safe.',
      }),
    filename: z.string().meta({ description: 'The name of the file as uploaded.' }),
    mimeType: z.string().meta({
      description: 'As declared for the upload; once ready, the type found in the file itself.',
    }),
    byteSize: z.int().nonnegative(),
    width: z.int().positive().nullable(),
    height: z.int().positive().nullable(),
    alt: z.string().nullable().meta({ description: 'Alternative text for screen readers.' }),
    focalPoint: FocalPoint.nullable().meta({ description: '`null`: crops keep the centre.' }),
    image: MediaImage.nullable().meta({ description: '`null` until the media is ready.' }),
    createdAt: Timestamp,
    updatedAt: Timestamp,
    version: z.int().positive(),
  })
  .meta({ id: 'Media', description: 'A file of the store’s media library (MED-003).' });

export const MediaList = listOf(Media).meta({ id: 'MediaList' });

export const CreateMediaUploadRequest = z
  .object({
    filename: z.string().trim().min(1).max(MEDIA_FILENAME_MAX_LENGTH),
    contentType: z.enum(MEDIA_CONTENT_TYPES),
    byteSize: z
      .int()
      .positive()
      .max(MEDIA_MAX_BYTES)
      .meta({
        description:
          `The file’s exact size in bytes; at most ${String(MEDIA_MAX_BYTES)}, and ` +
          `${String(MEDIA_SVG_MAX_BYTES)} for SVG (issue \`too_large\`).`,
      }),
  })
  .meta({ id: 'CreateMediaUploadRequest' });

export const MediaUpload = z
  .object({
    media: Media,
    upload: z.object({
      method: z.literal('PUT'),
      url: z.url().meta({ description: 'Pre-signed: send the file here, not to the API.' }),
      headers: z.record(z.string(), z.string()).meta({
        description:
          'Send exactly these headers with the file: storage refuses another type or length.',
      }),
      expiresAt: Timestamp,
    }),
  })
  .meta({ id: 'MediaUpload', description: 'A media record and where to upload its file.' });

export const UpdateMediaRequest = z
  .object({
    alt: z.string().trim().max(MEDIA_ALT_MAX_LENGTH).nullable().optional(),
    focalPoint: FocalPoint.nullable().optional(),
  })
  .meta({
    id: 'UpdateMediaRequest',
    description: 'Omitted fields stay as they are; `null` clears one.',
  });

const storeParams = z.object({ storeId: StoreId });
const mediaParams = z.object({ storeId: StoreId, mediaId: MediaId });

const MEDIA_PATH = '/admin/v1/stores/{storeId}/media';
const ONE_MEDIA_PATH = `${MEDIA_PATH}/{mediaId}` as const;

export const createMediaUpload = defineRoute({
  operationId: 'createMediaUpload',
  surface: 'admin',
  method: 'POST',
  path: `${MEDIA_PATH}/uploads`,
  summary: 'Request an upload slot',
  description:
    'Creates a `pending` media record and a pre-signed URL, valid for 15 minutes, that accepts ' +
    'exactly the declared type and size. Upload the file there, then call `completeMediaUpload`.',
  tags,
  permission: 'media:write',
  audit: 'media.created',
  params: storeParams,
  body: CreateMediaUploadRequest,
  responses: { 201: MediaUpload, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const completeMediaUpload = defineRoute({
  operationId: 'completeMediaUpload',
  surface: 'admin',
  method: 'POST',
  path: `${ONE_MEDIA_PATH}/complete`,
  summary: 'Confirm an upload',
  description:
    'Hands the uploaded file to inspection: `pending` media becomes `processing`, then `ready` ' +
    'or `failed`; read it again to see which. Media in any other state is returned unchanged.',
  tags,
  permission: 'media:write',
  audit: 'media.uploaded',
  params: mediaParams,
  responses: { 202: Media, 401: Problem, 403: Problem, 404: Problem },
});

export const listMedia = defineRoute({
  operationId: 'listMedia',
  surface: 'admin',
  method: 'GET',
  path: MEDIA_PATH,
  summary: 'List the media library',
  tags,
  permission: 'media:read',
  params: storeParams,
  query: z.object({
    ...pageQuery,
    sort: sortParam(['createdAt', 'filename'], '-createdAt'),
    q: searchParam.optional().meta({ description: 'Part of the file name or alternative text.' }),
    status: z.enum(MEDIA_STATUSES).optional(),
  }),
  responses: { 200: MediaList, 401: Problem, 403: Problem, 404: Problem, 422: Problem },
});

export const getMedia = defineRoute({
  operationId: 'getMedia',
  surface: 'admin',
  method: 'GET',
  path: ONE_MEDIA_PATH,
  summary: 'Get a media file',
  tags,
  permission: 'media:read',
  versioned: true,
  params: mediaParams,
  responses: { 200: Media, 401: Problem, 403: Problem, 404: Problem },
});

export const updateMedia = defineRoute({
  operationId: 'updateMedia',
  surface: 'admin',
  method: 'PATCH',
  path: ONE_MEDIA_PATH,
  summary: 'Describe a media file',
  description: 'Changes the alternative text and the focal point. Needs `If-Match`.',
  tags,
  permission: 'media:write',
  audit: 'media.updated',
  versioned: true,
  params: mediaParams,
  body: UpdateMediaRequest,
  responses: {
    200: Media,
    401: Problem,
    403: Problem,
    404: Problem,
    412: versionConflictOf(Media),
    422: Problem,
  },
});

export const deleteMedia = defineRoute({
  operationId: 'deleteMedia',
  surface: 'admin',
  method: 'DELETE',
  path: ONE_MEDIA_PATH,
  summary: 'Delete a media file',
  description:
    'Needs `If-Match`. Media in use (by products, collections, themes…) is deleted only with ' +
    '`confirm=true`; otherwise 409 with `meta.reason` `in_use` and `meta.uses`, the number of ' +
    'places that show it. The file is removed from storage within a day.',
  tags,
  permission: 'media:write',
  audit: 'media.deleted',
  versioned: true,
  params: mediaParams,
  query: z.object({
    confirm: z
      .stringbool()
      .default(false)
      .meta({ description: '`true` deletes the media even where it is in use.' }),
  }),
  responses: {
    204: null,
    401: Problem,
    403: Problem,
    404: Problem,
    409: Problem,
    412: versionConflictOf(Media),
  },
});

export const MEDIA_ROUTES = Object.freeze([
  createMediaUpload,
  completeMediaUpload,
  listMedia,
  getMedia,
  updateMedia,
  deleteMedia,
] as const);

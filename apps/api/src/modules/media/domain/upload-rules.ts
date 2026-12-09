// What the media library accepts (MED-001; security §6.4). An upload slot is issued only for a
// declared type and size the rules allow; after the upload, the file's own bytes are judged again,
// since a client can declare anything. The limits are those of `@sb/contracts` (media.ts), kept
// here because domain code depends on nothing but `@sb/core`; a test keeps the two equal.
import type { FieldIssue, Uuid } from '@sb/core';

/** The accepted types, by the name the image probe gives them. */
export const ACCEPTED_TYPES = Object.freeze({
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
} as const);

type AcceptedMimeType = (typeof ACCEPTED_TYPES)[keyof typeof ACCEPTED_TYPES];

export const SVG_MIME_TYPE = ACCEPTED_TYPES.svg;

export const MAX_BYTES = 20 * 1024 * 1024;
export const SVG_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_PIXELS = 50_000_000;
export const MAX_SIDE = 16_384;

/** How long an upload slot's URL is valid. */
export const UPLOAD_SLOT_SECONDS = 15 * 60;

const FILENAME_MAX_LENGTH = 255;

export type FailureReason =
  | 'missing'
  | 'too_large'
  | 'size_mismatch'
  | 'unsupported_type'
  | 'unreadable'
  | 'dimensions_too_large'
  | 'unsafe_svg';

/** Problems with an upload request beyond its contract, which already checked type and range. */
export function uploadIssues(request: {
  readonly contentType: string;
  readonly byteSize: number;
}): FieldIssue[] {
  if (request.contentType === SVG_MIME_TYPE && request.byteSize > SVG_MAX_BYTES) {
    return [
      {
        path: 'byteSize',
        code: 'too_large',
        message: `An SVG file may have at most ${String(SVG_MAX_BYTES)} bytes.`,
      },
    ];
  }
  return [];
}

const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/**
 * The file name as the library shows it: the last segment of a path, without control or format
 * characters, at most 255 characters; `upload` when nothing is left.
 */
export function cleanFilename(name: string): string {
  const segment = name.split(/[/\\]/).at(-1) ?? '';
  const cleaned = segment.replace(CONTROL_OR_SEPARATOR, '').trim();
  return cleaned === '' ? 'upload' : Array.from(cleaned).slice(0, FILENAME_MAX_LENGTH).join('');
}

/** Where the original lives in the media bucket (system architecture §12). */
export function storageKeyOf(storeId: Uuid, mediaId: Uuid): string {
  return `stores/${storeId}/media/${mediaId}/original`;
}

/** What the image probe found in a file's bytes. */
export type ProbeResult =
  | {
      readonly kind: 'image';
      /** The probe's name of the format, such as `png`, `svg` or `heic`. */
      readonly type: string;
      readonly width: number;
      readonly height: number;
    }
  /** A known format, but the header is broken or truncated. */
  | { readonly kind: 'unreadable' }
  /** No image format the probe knows. */
  | { readonly kind: 'unknown' };

export type Verdict =
  | {
      readonly ok: true;
      readonly mimeType: AcceptedMimeType;
      readonly width: number;
      readonly height: number;
    }
  | { readonly ok: false; readonly reason: FailureReason };

function acceptedMimeType(type: string): AcceptedMimeType | undefined {
  return Object.hasOwn(ACCEPTED_TYPES, type)
    ? ACCEPTED_TYPES[type as keyof typeof ACCEPTED_TYPES]
    : undefined;
}

/**
 * Whether a stored file may become ready, judged on its own bytes: an accepted image type
 * whatever was declared (a renamed PNG that is really a JPEG is a JPEG), within the size and pixel
 * limits. `declaredByteSize` is what the upload slot was issued for; `null` skips that check,
 * for a file the platform rewrote itself (a sanitized SVG).
 */
export function judgeFile(
  probe: ProbeResult,
  byteSize: number,
  declaredByteSize: number | null,
): Verdict {
  if (byteSize > MAX_BYTES) return { ok: false, reason: 'too_large' };
  if (declaredByteSize !== null && byteSize !== declaredByteSize) {
    return { ok: false, reason: 'size_mismatch' };
  }
  if (probe.kind === 'unknown') return { ok: false, reason: 'unsupported_type' };
  if (probe.kind === 'unreadable') return { ok: false, reason: 'unreadable' };
  const mimeType = acceptedMimeType(probe.type);
  if (mimeType === undefined) return { ok: false, reason: 'unsupported_type' };
  if (mimeType === SVG_MIME_TYPE && byteSize > SVG_MAX_BYTES) {
    return { ok: false, reason: 'too_large' };
  }
  const { width, height } = probe;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    return { ok: false, reason: 'unreadable' };
  }
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    return { ok: false, reason: 'dimensions_too_large' };
  }
  return { ok: true, mimeType, width, height };
}

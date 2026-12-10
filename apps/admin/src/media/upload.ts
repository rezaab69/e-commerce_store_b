// Uploads to the media library (MED-001, MED-003): the API gives a slot with a pre-signed address,
// the browser sends the file there, straight to object storage and never through the API, and the
// API is told the upload is complete; the worker then inspects the file and makes it ready. The
// file goes with exactly the headers the slot names, so storage refuses another type or length.
import { MEDIA_CONTENT_TYPES, MEDIA_MAX_BYTES, MEDIA_SVG_MAX_BYTES } from '@sb/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';

import type { AdminApi, Media } from '../api.ts';

type ContentType = (typeof MEDIA_CONTENT_TYPES)[number];

type UploadRefusal = 'unsupported_type' | 'too_large';

function isContentType(type: string): type is ContentType {
  return (MEDIA_CONTENT_TYPES as readonly string[]).includes(type);
}

/** Why the library would refuse the file before anything is sent, or `null`. */
function refusalOf(file: { readonly type: string; readonly size: number }): UploadRefusal | null {
  if (!isContentType(file.type)) return 'unsupported_type';
  const limit = file.type === 'image/svg+xml' ? MEDIA_SVG_MAX_BYTES : MEDIA_MAX_BYTES;
  return file.size > limit || file.size === 0 ? 'too_large' : null;
}

/** Storage did not take the file. */
class StorageRefused extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Storage refused the upload with ${String(status)}`);
    this.name = 'StorageRefused';
    this.status = status;
  }
}

/** Sends one file to the library; the media it answers is `processing` until the worker is done. */
async function uploadMedia(
  api: AdminApi,
  storeId: string,
  file: File,
  fetchFile: typeof fetch = fetch,
): Promise<Media> {
  const slot = await api.createMediaUpload({
    params: { storeId },
    // Verified boundary: `refusalOf` checked the type before the upload began.
    body: { filename: file.name, contentType: file.type as ContentType, byteSize: file.size },
  });
  const stored = await fetchFile(slot.upload.url, {
    method: slot.upload.method,
    headers: slot.upload.headers,
    body: file,
  });
  if (!stored.ok) throw new StorageRefused(stored.status);
  return api.completeMediaUpload({ params: { storeId, mediaId: slot.media.id } });
}

type UploadState =
  | { readonly phase: 'refused'; readonly reason: UploadRefusal }
  | { readonly phase: 'uploading' }
  | { readonly phase: 'processing'; readonly mediaId: string }
  | { readonly phase: 'ready'; readonly media: Media }
  | { readonly phase: 'failed'; readonly error: unknown; readonly mediaId?: string };

export interface Upload {
  readonly key: string;
  readonly filename: string;
  readonly state: UploadState;
}

/** How often media that is being inspected is asked for again. */
const POLL_MS = 1_000;

/**
 * Uploads several files at once and follows each until it is ready or failed. `onReady` hears of
 * each one that became ready, in the order they finished.
 */
export function useMediaUploads(
  api: AdminApi,
  storeId: string,
  onReady?: (media: Media) => void,
): {
  readonly uploads: readonly Upload[];
  readonly upload: (files: readonly File[]) => void;
  readonly clear: () => void;
} {
  const queryClient = useQueryClient();
  const [uploads, setUploads] = useState<readonly Upload[]>([]);
  /** Moves after each round of polling, so that media still being inspected is asked for again. */
  const [round, setRound] = useState(0);
  const counterRef = useRef(0);
  const notifyReady = useEffectEvent((media: Media) => {
    onReady?.(media);
  });

  const update = useCallback((key: string, state: UploadState) => {
    setUploads((current) => current.map((each) => (each.key === key ? { ...each, state } : each)));
  }, []);

  const upload = useCallback(
    (files: readonly File[]) => {
      const added = files.map((file) => {
        counterRef.current += 1;
        const refusal = refusalOf(file);
        return {
          file,
          key: `upload-${String(counterRef.current)}`,
          state:
            refusal === null
              ? ({ phase: 'uploading' } as const)
              : ({ phase: 'refused', reason: refusal } as const),
        };
      });
      setUploads((current) => [
        ...current,
        ...added.map(({ key, file, state }) => ({ key, filename: file.name, state })),
      ]);
      for (const { key, file, state } of added) {
        if (state.phase !== 'uploading') continue;
        uploadMedia(api, storeId, file).then(
          (media) => {
            update(key, { phase: 'processing', mediaId: media.id });
          },
          (error: unknown) => {
            update(key, { phase: 'failed', error });
          },
        );
      }
    },
    [api, storeId, update],
  );

  useEffect(() => {
    const waiting = uploads.flatMap(({ key, state }) =>
      state.phase === 'processing' ? [{ key, mediaId: state.mediaId }] : [],
    );
    if (waiting.length === 0) return;
    const timer = setTimeout(() => {
      const polls = waiting.map(({ key, mediaId }) =>
        api.getMedia({ params: { storeId, mediaId } }).then(
          (media) => {
            if (media.status === 'ready') {
              update(key, { phase: 'ready', media });
              notifyReady(media);
              void queryClient.invalidateQueries({ queryKey: ['stores', storeId, 'media'] });
            } else if (media.status === 'failed') {
              update(key, { phase: 'failed', error: media.failureReason, mediaId });
            }
          },
          (error: unknown) => {
            update(key, { phase: 'failed', error, mediaId });
          },
        ),
      );
      void Promise.all(polls).then(() => {
        setRound((current) => current + 1);
      });
    }, POLL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [uploads, round, api, storeId, update, queryClient]);

  const clear = useCallback(() => {
    setUploads((current) =>
      current.filter(({ state }) => state.phase === 'uploading' || state.phase === 'processing'),
    );
  }, []);

  return { uploads, upload, clear };
}

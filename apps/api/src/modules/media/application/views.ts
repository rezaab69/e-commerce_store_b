// Media as the API shows them: the record, and for a ready image its delivery URLs (MED-002).
import { renditionWidths, THUMBNAIL_SIZE } from '../domain/renditions.ts';
import { SVG_MIME_TYPE } from '../domain/upload-rules.ts';
import type { ImageTransformer, MediaRecord } from './ports.ts';

interface MediaImageView {
  readonly thumbnailUrl: string;
  readonly sizes: readonly { readonly width: number; readonly url: string }[];
}

export interface MediaView extends MediaRecord {
  readonly image: MediaImageView | null;
}

export function mediaView(record: MediaRecord, images: ImageTransformer): MediaView {
  if (record.status !== 'ready' || record.width === null) return { ...record, image: null };
  const vector = record.mimeType === SVG_MIME_TYPE;
  return {
    ...record,
    image: {
      thumbnailUrl: images.url(record.storageKey, {
        kind: 'crop',
        width: THUMBNAIL_SIZE,
        height: THUMBNAIL_SIZE,
        focalPoint: record.focalPoint,
      }),
      sizes: renditionWidths(record.width, vector).map((width) => ({
        width,
        url: images.url(record.storageKey, { kind: 'fit', width }),
      })),
    },
  };
}

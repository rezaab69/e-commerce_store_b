// The image probe on image-size, which reads a format's magic bytes and header without decoding
// the image: a decompression bomb is measured, never inflated. Dimensions are as displayed: EXIF
// orientations 5 to 8 turn the image a quarter, which imgproxy applies when it renders.
import { imageSize } from 'image-size';

import type { ImageProbe } from '../application/ports.ts';
import type { ProbeResult } from '../domain/upload-rules.ts';

const QUARTER_TURNS = new Set([5, 6, 7, 8]);

export class ImageSizeProbe implements ImageProbe {
  probe(bytes: Uint8Array): ProbeResult {
    let measured: ReturnType<typeof imageSize>;
    try {
      measured = imageSize(bytes);
    } catch (error) {
      // image-size names a format it does not know "unsupported file type"; any other error is a
      // format it knows with a broken or truncated header.
      return error instanceof TypeError && error.message.startsWith('unsupported file type')
        ? { kind: 'unknown' }
        : { kind: 'unreadable' };
    }
    const { width, height, type, orientation } = measured;
    if (type === undefined) return { kind: 'unknown' };
    const turned = orientation !== undefined && QUARTER_TURNS.has(orientation);
    return {
      kind: 'image',
      type,
      width: turned ? height : width,
      height: turned ? width : height,
    };
  }
}

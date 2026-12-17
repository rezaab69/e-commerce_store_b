// The first pixel of a PNG (www.w3.org/TR/png-3), enough to read the 1 × 1 image the image service
// makes of a picture for its color on average. Every filter leaves the first pixel of the first
// row as it is, since the bytes to its left and above count as zero, so only the chunks are read
// and the image data inflated: never more than the pixel's own bytes.
import { inflateSync } from 'node:zlib';

export interface Pixel {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  /** 0 is transparent, 255 opaque. */
  readonly alpha: number;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Samples per pixel by color type: grey, RGB, palette, grey and alpha, RGBA. */
const SAMPLES: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** More than any 1 × 1 image inflates to; an image that inflates further is refused. */
const MAX_INFLATED = 1024;

interface Chunks {
  readonly header: Uint8Array;
  readonly palette: Uint8Array | null;
  readonly transparency: Uint8Array | null;
  readonly data: readonly Uint8Array[];
}

function chunksOf(png: Uint8Array): Chunks | null {
  if (png.length < SIGNATURE.length || SIGNATURE.some((byte, index) => png[index] !== byte)) {
    return null;
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let header: Uint8Array | null = null;
  let palette: Uint8Array | null = null;
  let transparency: Uint8Array | null = null;
  const data: Uint8Array[] = [];
  let offset = SIGNATURE.length;
  while (offset + 8 <= png.length) {
    const length = view.getUint32(offset);
    const type = String.fromCodePoint(...png.subarray(offset + 4, offset + 8));
    const end = offset + 8 + length;
    // A chunk ends with its checksum, which is not checked: the image service is trusted.
    if (end + 4 > png.length) return null;
    const body = png.subarray(offset + 8, end);
    if (type === 'IEND') break;
    if (type === 'IHDR') header = body;
    else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') transparency = body;
    else if (type === 'IDAT') data.push(body);
    offset = end + 4;
  }
  return header === null || header.length < 13 || data.length === 0
    ? null
    : { header, palette, transparency, data };
}

/** The first pixel, in 8 bits a channel; `null` for bytes that are not a PNG it can read. */
export function firstPixelOf(png: Uint8Array): Pixel | null {
  const chunks = chunksOf(png);
  if (chunks === null) return null;
  const depth = chunks.header[8] ?? 0;
  const colorType = chunks.header[9] ?? 0;
  const interlaced = chunks.header[12] !== 0;
  const samples = SAMPLES[colorType];
  if (samples === undefined || ![1, 2, 4, 8, 16].includes(depth) || interlaced) return null;
  let row: Buffer;
  try {
    row = inflateSync(Buffer.concat(chunks.data), { maxOutputLength: MAX_INFLATED });
  } catch {
    return null;
  }
  const bytesPerSample = depth === 16 ? 2 : 1;
  const pixelBytes = Math.max(1, (samples * depth) / 8);
  if (row.length < 1 + pixelBytes) return null;
  // A sample of 16 bits keeps its high byte; one of fewer than 8 is scaled up to 8.
  const sample = (index: number): number => {
    if (depth >= 8) return row[1 + index * bytesPerSample] ?? 0;
    const levels = (1 << depth) - 1;
    const raw = (row[1] ?? 0) >> (8 - depth);
    return Math.round((raw * 255) / levels);
  };
  switch (colorType) {
    case 0: {
      const grey = sample(0);
      return { red: grey, green: grey, blue: grey, alpha: 255 };
    }
    case 2:
      return { red: sample(0), green: sample(1), blue: sample(2), alpha: 255 };
    case 3: {
      const index = depth >= 8 ? (row[1] ?? 0) : (row[1] ?? 0) >> (8 - depth);
      const palette = chunks.palette;
      if (palette === null || palette.length < index * 3 + 3) return null;
      return {
        red: palette[index * 3] ?? 0,
        green: palette[index * 3 + 1] ?? 0,
        blue: palette[index * 3 + 2] ?? 0,
        alpha: chunks.transparency?.[index] ?? 255,
      };
    }
    case 4: {
      const grey = sample(0);
      return { red: grey, green: grey, blue: grey, alpha: sample(1) };
    }
    default:
      return { red: sample(0), green: sample(1), blue: sample(2), alpha: sample(3) };
  }
}

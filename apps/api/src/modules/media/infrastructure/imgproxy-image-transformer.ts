// `ImageTransformer` on imgproxy (system architecture §12; tech stack §3.7): delivery URLs whose
// path is signed with HMAC-SHA256 over the salt and the path, keyed and salted with the hex
// secrets imgproxy shares. imgproxy refuses an unsigned or altered URL, so nobody can ask it for
// sizes the platform did not offer, nor for the original. Every rendition is WebP: every browser
// the platform supports shows it, and one format per URL keeps CDN caching simple.
import { createHmac } from 'node:crypto';

import type { ImageTransformer, Transform } from '../application/ports.ts';

export interface ImgproxySettings {
  /** The public origin of the image domain, such as `https://cdn.<STORES_DOMAIN>`. */
  readonly baseUrl: string;
  /** Hexadecimal, as imgproxy's `IMGPROXY_KEY` and `IMGPROXY_SALT`. */
  readonly key: string;
  readonly salt: string;
  readonly bucket: string;
}

/** A coordinate of a focal point, as imgproxy reads it: at most 4 decimals. */
function coordinate(value: number): string {
  return String(Math.round(value * 10_000) / 10_000);
}

function optionsOf(transform: Transform): string {
  if (transform.kind === 'fit') return `rs:fit:${String(transform.width)}:0`;
  const { width, height, focalPoint } = transform;
  const gravity =
    focalPoint === null ? 'g:ce' : `g:fp:${coordinate(focalPoint.x)}:${coordinate(focalPoint.y)}`;
  return `rs:fill:${String(width)}:${String(height)}/${gravity}`;
}

export class ImgproxyImageTransformer implements ImageTransformer {
  readonly #baseUrl: string;
  readonly #key: Buffer;
  readonly #salt: Buffer;
  readonly #bucket: string;

  constructor(settings: ImgproxySettings) {
    this.#baseUrl = settings.baseUrl.replace(/\/+$/, '');
    this.#key = Buffer.from(settings.key, 'hex');
    this.#salt = Buffer.from(settings.salt, 'hex');
    this.#bucket = settings.bucket;
  }

  url(storageKey: string, transform: Transform): string {
    return this.#signed(`/${optionsOf(transform)}/f:webp/${this.#source(storageKey)}`);
  }

  /**
   * The image squeezed into one pixel, as a PNG: its color on average (P3.8.4). Only the worker
   * asks for it; imgproxy decodes the original within its own limits.
   */
  sampleUrl(storageKey: string): string {
    return this.#signed(`/rs:force:1:1/f:png/${this.#source(storageKey)}`);
  }

  #source(storageKey: string): string {
    return Buffer.from(`s3://${this.#bucket}/${storageKey}`).toString('base64url');
  }

  #signed(path: string): string {
    const signature = createHmac('sha256', this.#key)
      .update(this.#salt)
      .update(path)
      .digest('base64url');
    return `${this.#baseUrl}/${signature}${path}`;
  }
}

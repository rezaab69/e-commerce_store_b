// `ImageColorSampler` on imgproxy (P3.8.4): the worker asks for the image squeezed into one pixel
// and reads that pixel. It runs between the inspection's units of work, so no transaction waits on
// it, and it never fails an inspection: an image whose color is not known has no placeholder.
import type { ImageColorSampler } from '../application/ports.ts';
import type { ImgproxyImageTransformer } from './imgproxy-image-transformer.ts';
import { firstPixelOf } from './png-pixel.ts';

/** How long the worker waits for the pixel. */
const SAMPLE_TIMEOUT_MS = 5_000;

/** The most a one-pixel PNG may weigh: a few chunks and their metadata. */
const MAX_SAMPLE_BYTES = 64 * 1024;

/**
 * Only an image opaque everywhere, whose one pixel is therefore opaque, gets a color: pages show it
 * behind the image, which would show through anything transparent.
 */
const OPAQUE = 255;

function hex(value: number): string {
  return value.toString(16).padStart(2, '0');
}

export class ImgproxyColorSampler implements ImageColorSampler {
  readonly #images: Pick<ImgproxyImageTransformer, 'sampleUrl'>;
  readonly #fetch: typeof fetch;
  readonly #onFailure: (error: unknown) => void;

  constructor(
    images: Pick<ImgproxyImageTransformer, 'sampleUrl'>,
    {
      fetch: fetchFn = fetch,
      onFailure,
    }: { readonly fetch?: typeof fetch; readonly onFailure: (error: unknown) => void },
  ) {
    this.#images = images;
    this.#fetch = fetchFn;
    this.#onFailure = onFailure;
  }

  async averageColor(storageKey: string): Promise<string | null> {
    try {
      const response = await this.#fetch(this.#images.sampleUrl(storageKey), {
        signal: AbortSignal.timeout(SAMPLE_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`imgproxy answered ${String(response.status)} for a sample`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length > MAX_SAMPLE_BYTES) throw new Error('imgproxy answered a large sample');
      const pixel = firstPixelOf(bytes);
      if (pixel === null) throw new Error('imgproxy answered a sample that is no PNG');
      if (pixel.alpha < OPAQUE) return null;
      return `#${hex(pixel.red)}${hex(pixel.green)}${hex(pixel.blue)}`;
    } catch (error) {
      this.#onFailure(error);
      return null;
    }
  }
}

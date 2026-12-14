// `Image` (storefront §3.2, §14 Performance): the only way a theme shows an image. Intrinsic
// dimensions reserve its space, a source set offers the resized versions the API made addresses for
// (the image service picks the format the browser accepts), images load lazily unless marked as the page's largest above the
// fold, and the alt text comes from the media file.
import type { JSX } from 'react';

import type { StorefrontImage } from '../data/types.ts';

/** The width of the version for browsers that read no source set: the first one this wide. */
const FALLBACK_WIDTH = 800;

export interface ImageProps {
  /** Nothing is rendered without an image: the section shows its empty state instead. */
  readonly image: StorefrontImage | null;
  /** How wide the image is displayed, as in the `sizes` attribute, such as `(min-width: 60em) 50vw, 100vw`. */
  readonly sizes: string;
  /** The page's largest image above the fold: loaded at once and with high priority. */
  readonly priority?: boolean;
  /** Purely decorative: hidden from assistive technology, whatever its alt text. */
  readonly decorative?: boolean;
  readonly className?: string;
}

export function Image({
  image,
  sizes,
  priority = false,
  decorative = false,
  className,
}: ImageProps): JSX.Element | null {
  if (image === null) return null;
  const fallback = image.sizes.find(({ width }) => width >= FALLBACK_WIDTH)?.url ?? image.url;
  const focus = image.focalPoint;
  return (
    <img
      src={fallback}
      srcSet={image.sizes.map(({ width, url }) => `${url} ${String(width)}w`).join(', ')}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={decorative ? '' : image.alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      {...(className === undefined ? {} : { className })}
      {...(focus === null
        ? {}
        : { style: { objectPosition: `${String(focus.x * 100)}% ${String(focus.y * 100)}%` } })}
    />
  );
}

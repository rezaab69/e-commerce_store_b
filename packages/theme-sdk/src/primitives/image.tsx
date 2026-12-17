// `Image` (storefront §3.2, §14 Performance; P3.8.4): the only way a theme shows an image.
// Intrinsic dimensions reserve its space, filled with the image's color on average until it loads;
// a source set offers the resized versions the API made addresses for, all WebP; images load
// lazily, unless marked as the page's largest above the fold, which is fetched at once, with high
// priority, and announced in the document's head so the browser asks for it before it reaches the
// image (React adds that preload itself for an eager image of high priority); and the alt text
// comes from the media file.
import type { CSSProperties, JSX } from 'react';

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
  const srcSet = image.sizes.map(({ width, url }) => `${url} ${String(width)}w`).join(', ');
  const focus = image.focalPoint;
  const style: CSSProperties = {
    ...(image.placeholder === null ? {} : { backgroundColor: image.placeholder }),
    ...(focus === null
      ? {}
      : { objectPosition: `${String(focus.x * 100)}% ${String(focus.y * 100)}%` }),
  };
  return (
    <img
      src={fallback}
      srcSet={srcSet}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={decorative ? '' : image.alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      {...(className === undefined ? {} : { className })}
      {...(Object.keys(style).length === 0 ? {} : { style })}
    />
  );
}

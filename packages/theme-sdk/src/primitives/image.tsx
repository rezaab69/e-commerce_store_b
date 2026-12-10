// `Image` (storefront §3.2, §14 Performance): the only way a theme shows an image. Intrinsic
// dimensions reserve its space, a source set offers resized versions (the image service picks the
// format the browser accepts), images load lazily unless marked as the page's largest above the
// fold, and the alt text comes from the media file.
import type { JSX } from 'react';

import type { StorefrontImage } from '../data/types.ts';
import { renderContext } from './context.ts';

/** The widths offered in a source set, in pixels; no wider than the original. */
export const IMAGE_WIDTHS = [160, 320, 480, 640, 800, 1024, 1280, 1600, 2048] as const;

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

/** The widths of a source set for an image `width` pixels wide. */
export function sourceWidths(width: number): readonly number[] {
  const widths: number[] = IMAGE_WIDTHS.filter((candidate) => candidate < width);
  const widest = IMAGE_WIDTHS[IMAGE_WIDTHS.length - 1] ?? width;
  // The original's own width, unless it is wider than any width offered.
  return width > widest ? widths : [...widths, width];
}

export function Image({
  image,
  sizes,
  priority = false,
  decorative = false,
  className,
}: ImageProps): JSX.Element | null {
  if (image === null) return null;
  const { imageUrl } = renderContext();
  const widths = sourceWidths(image.width);
  const fallback = widths.find((width) => width >= 800) ?? widths[widths.length - 1] ?? image.width;
  const focus = image.focalPoint;
  return (
    <img
      src={imageUrl(image, fallback)}
      srcSet={widths.map((width) => `${imageUrl(image, width)} ${String(width)}w`).join(', ')}
      sizes={sizes}
      width={image.width}
      height={image.height}
      alt={decorative ? '' : image.alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      {...(priority ? { fetchPriority: 'high' as const } : {})}
      {...(className === undefined ? {} : { className })}
      {...(focus === undefined
        ? {}
        : { style: { objectPosition: `${String(focus.x * 100)}% ${String(focus.y * 100)}%` } })}
    />
  );
}

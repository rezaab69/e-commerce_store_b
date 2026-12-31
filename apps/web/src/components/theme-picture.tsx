// A theme's demo as a picture (public/themes/, taken by e2e/tools/theme-pictures.ts), in the
// language of the page: a store in Persian runs from right to left.
import type { JSX } from 'react';

import type { Locale } from '../locales.ts';

/** The themes that have pictures; a newer one is shown by its colors alone until it has. */
const PICTURED: ReadonlySet<string> = new Set(['base', 'atelier', 'bazaar', 'boutique']);

export function ThemePicture({
  slug,
  locale,
  alt,
  first = false,
}: {
  readonly slug: string;
  readonly locale: Locale;
  readonly alt: string;
  /** Whether it is on the screen at once, and so is loaded before the others. */
  readonly first?: boolean;
}): JSX.Element | null {
  if (!PICTURED.has(slug)) return null;
  return (
    // The files are made in the right size and format; Next.js has nothing to add.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className="picture"
      src={`/themes/${slug}-${locale}.webp`}
      width={1200}
      height={825}
      alt={alt}
      loading={first ? 'eager' : 'lazy'}
      fetchPriority={first ? 'high' : 'auto'}
    />
  );
}

// The render context the primitives read: the store's locale and formatters, the preview token,
// and how images are resized. Sections are React Server Components, which cannot read React
// context, so the runtime registers a function that returns the current request's context (for
// example through React's `cache`), and the primitives call it.
import type { Formatters, TextDirection } from '@sb/i18n';

import type { StorefrontImage } from '../data/types.ts';

/** Text the primitives need, in the store's language, from the storefront's message catalog. */
export interface PrimitiveLabels {
  readonly regularPrice: string;
  readonly salePrice: string;
}

export interface RenderContext {
  readonly locale: string;
  readonly direction: TextDirection;
  readonly formatters: Formatters;
  /** `draft` while previewing (storefront §11): `Link` then carries the preview token. */
  readonly mode: 'live' | 'draft';
  readonly previewToken: string | null;
  /** The address of a version of an image `width` pixels wide (storefront §14, Performance). */
  readonly imageUrl: (image: StorefrontImage, width: number) => string;
  readonly labels: PrimitiveLabels;
}

let current: (() => RenderContext) | null = null;

/** Registers how the primitives find the current request's context; the runtime calls it once. */
export function configureRenderContext(getter: (() => RenderContext) | null): void {
  current = getter;
}

/** The context of the request being rendered. */
export function renderContext(): RenderContext {
  if (current === null) {
    throw new Error(
      'The theme SDK has no render context: the runtime calls configureRenderContext first.',
    );
  }
  return current();
}

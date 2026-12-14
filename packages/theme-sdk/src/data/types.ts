// The storefront data a theme sees (storefront §3.2, §7): what its loaders get from the data client
// and what its components render. They are derived from the Storefront API's contracts, so a theme
// cannot drift from what the API answers; themes import only the SDK, which names them.
import type * as contracts from '@sb/contracts';
import type { Brand, Money } from '@sb/core';
import type { z } from 'zod';

/**
 * HTML that was sanitized before it reached the theme: descriptions sanitized by the API on write,
 * and `richtext` settings sanitized when the template was saved. Themes cannot create it; they
 * render it with `RichText`.
 */
export type RichTextHtml = Brand<string, 'RichTextHtml'>;

/**
 * An answer of the Storefront API as themes see it: read-only, its amounts and its HTML with the
 * types that only they have, which `Money`, `Price` and `RichText` accept.
 */
export type Shown<T> =
  T extends z.output<typeof contracts.Money>
    ? Money
    : T extends readonly (infer Item)[]
      ? readonly Shown<Item>[]
      : T extends object
        ? { readonly [K in keyof T]: K extends 'descriptionHtml' ? RichTextHtml : Shown<T[K]> }
        : T;

/** An image with its resized versions, the narrowest first, for `Image`. */
export type StorefrontImage = Shown<z.output<typeof contracts.StorefrontImage>>;

/** A product as lists and cards show it. */
export type StorefrontProductSummary = Shown<z.output<typeof contracts.StorefrontProductSummary>>;

export type StorefrontVariant = Shown<z.output<typeof contracts.StorefrontVariant>>;

export type StorefrontProduct = Shown<z.output<typeof contracts.StorefrontProduct>>;

export type StorefrontCollection = Shown<z.output<typeof contracts.StorefrontCollection>>;

// Menus and pages are the SDK's own until the Storefront API has them (P3-WP6, P5).
export interface StorefrontMenuItem {
  readonly title: string;
  readonly href: string;
  readonly items: readonly StorefrontMenuItem[];
}

export interface StorefrontMenu {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly items: readonly StorefrontMenuItem[];
}

export interface StorefrontPage {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly body: RichTextHtml;
}

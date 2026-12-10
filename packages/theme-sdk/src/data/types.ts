// The storefront data a theme sees (storefront §3.2, §7): what its loaders get from the data client
// and what its components render. Themes import only the SDK, so these types are the SDK's; the
// Storefront API (P3-WP3) answers in these shapes.
import type { Brand, Money } from '@sb/core';

/**
 * HTML that was sanitized before it reached the theme: descriptions sanitized by the API on write,
 * and `richtext` settings sanitized when the template was saved. Themes cannot create it; they
 * render it with `RichText`.
 */
export type RichTextHtml = Brand<string, 'RichTextHtml'>;

export interface StorefrontImage {
  readonly id: string;
  /** The delivery address of the original; `Image` asks the runtime for resized versions. */
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
  /** Fractions of the width and height, from 0 to 1. */
  readonly focalPoint?: { readonly x: number; readonly y: number };
}

/** A product as lists and cards show it. */
export interface StorefrontProductSummary {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly vendor: string | null;
  readonly featuredImage: StorefrontImage | null;
  /** The lowest price of its available variants, or of all of them when none is available. */
  readonly price: Money;
  readonly compareAtPrice: Money | null;
  /** Whether the price differs between variants ("from" prices). */
  readonly priceVaries: boolean;
  readonly available: boolean;
}

export interface StorefrontVariant {
  readonly id: string;
  readonly title: string;
  readonly sku: string | null;
  /** The variant's value of each of the product's options, in order. */
  readonly options: readonly string[];
  readonly price: Money;
  readonly compareAtPrice: Money | null;
  readonly available: boolean;
  readonly imageId: string | null;
}

export interface StorefrontProduct extends StorefrontProductSummary {
  readonly description: RichTextHtml;
  readonly productType: string | null;
  readonly tags: readonly string[];
  readonly images: readonly StorefrontImage[];
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  readonly variants: readonly StorefrontVariant[];
}

export interface StorefrontCollection {
  readonly id: string;
  readonly handle: string;
  readonly title: string;
  readonly description: RichTextHtml;
  readonly image: StorefrontImage | null;
}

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

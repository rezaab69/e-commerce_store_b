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
        ? {
            readonly [K in keyof T]: K extends 'descriptionHtml' | 'bodyHtml'
              ? RichTextHtml
              : Shown<T[K]>;
          }
        : T;

/** An image with its resized versions, the narrowest first, for `Image`. */
export type StorefrontImage = Shown<z.output<typeof contracts.StorefrontImage>>;

/** A product as lists and cards show it. */
export type StorefrontProductSummary = Shown<z.output<typeof contracts.StorefrontProductSummary>>;

/** A shopper's words about a product they bought. */
export type StorefrontReview = Shown<z.output<typeof contracts.StorefrontReview>>;

/** What a product's reviews add up to. */
export type StorefrontRating = Shown<z.output<typeof contracts.Rating>>;

export type StorefrontVariant = Shown<z.output<typeof contracts.StorefrontVariant>>;

export type StorefrontProduct = Shown<z.output<typeof contracts.StorefrontProduct>>;

export type StorefrontCollection = Shown<z.output<typeof contracts.StorefrontCollection>>;

/** A menu item with its link resolved, and its children; what shoppers cannot see is left out. */
export type StorefrontMenuItem = Shown<z.output<typeof contracts.StorefrontMenuItem>>;

export type StorefrontMenu = Shown<z.output<typeof contracts.StorefrontMenu>>;

/**
 * What the products of a listing can be filtered by, the most frequent values first. The counts
 * of a facet follow every filter but its own, so that a second value of it can be added.
 */
export type StorefrontFacets = Shown<z.output<typeof contracts.StorefrontFacets>>;

/** A policy of the store, named by its type: the theme's catalog has its title. */
export type StorefrontPolicy = Shown<z.output<typeof contracts.StorefrontPolicy>>;

/** A page of the store's own text. */
export type StorefrontPage = Shown<z.output<typeof contracts.StorefrontPage>>;

export type StorefrontBlog = Shown<z.output<typeof contracts.StorefrontBlog>>;

/** An article as a blog's list shows it. */
export type StorefrontArticleSummary = Shown<z.output<typeof contracts.StorefrontArticleSummary>>;

export type StorefrontArticle = Shown<z.output<typeof contracts.StorefrontArticle>>;

// What a shopper chose on a collection or search page (P3-WP7): `listing.ts` reads and writes it.
/** `field` ascending, `-field` descending; `null` for the page's own order. */
export type ProductSort = (typeof contracts.COLLECTION_PRODUCT_SORTS)[number];

export interface ProductListing {
  /** `null`: the collection's own order, or the most relevant first in search. */
  readonly sort: ProductSort | null;
  /** `true`: products that can be bought; `false`: the others; `null`: both. */
  readonly available: boolean | null;
  readonly vendors: readonly string[];
  readonly productTypes: readonly string[];
  readonly tags: readonly string[];
  /** For each option, the values chosen: any of them matches, and every option must. */
  readonly options: readonly { readonly name: string; readonly values: readonly string[] }[];
  /** Bounds of the products' lowest prices, in minor units of the store's currency. */
  readonly price: { readonly min: number | null; readonly max: number | null };
  /** Where the page starts, as the API answered it; `null` for the first page. */
  readonly cursor: string | null;
}

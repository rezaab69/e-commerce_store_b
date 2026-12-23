// The render context the primitives read: the store's locale and formatters, and the preview token.
// Sections are React Server Components, which cannot read React
// context, so the runtime registers a function that returns the current request's context (for
// example through React's `cache`), and the primitives call it.
import type { PolicyType } from '@sb/contracts';
import { type CurrencyCode, type Money, money } from '@sb/core';
import type { Formatters, TextDirection } from '@sb/i18n';

/** Text the primitives need, in the store's language, from the storefront's message catalog. */
export interface PrimitiveLabels {
  readonly regularPrice: string;
  readonly salePrice: string;
  /** A lowest price among several, such as "From €12.00", around the formatted amount. */
  readonly priceFrom: (price: string) => string;
}

export interface RenderContext {
  readonly locale: string;
  readonly direction: TextDirection;
  readonly formatters: Formatters;
  /** The store's currency, in which prices are shown and typed. */
  readonly currency: CurrencyCode;
  /** `draft` while previewing (storefront §11): `Link` then carries the preview token. */
  readonly mode: 'live' | 'draft';
  readonly previewToken: string | null;
  readonly labels: PrimitiveLabels;
  /** The theme's text in the store's language (`translator`). */
  text(key: string, values?: Readonly<Record<string, string | number>>): string;
  /** What themes may show of the store. */
  readonly store: StoreInfo;
}

/** The store a page belongs to, as a theme may show it (a header without a logo shows its name). */
export interface StoreInfo {
  readonly name: string;
  /**
   * Whether shoppers can sign in: a header then links to `/account`, a page of the platform that no
   * theme renders (storefront §10).
   */
  readonly customerAccounts: boolean;
  /** The policies the store has written, at `/policies/{type}`, in the order to link to them. */
  readonly policies: readonly PolicyType[];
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

/** The store of the page being rendered: its name, for a header without a logo. */
export function currentStore(): StoreInfo {
  return renderContext().store;
}

/** An amount in minor units of the store's currency, as a filter's price bounds are. */
export function storeMoney(amount: number): Money {
  return money(amount, renderContext().currency);
}

// A cart for the sample store, kept by the preview while it runs: enough to try a theme's product
// form and its cart. A store's own cart answers the same questions (`CART_PATHS`).
import type { CurrencyCode } from '@sb/core';
import { createFormatters } from '@sb/i18n';
import { multiplyMoney, sumMoney } from '@sb/pricing';
import { CART_PATHS, type CartAnswer, SAMPLE, type ShownCartLine } from '@sb/theme-sdk/runtime';

const CURRENCY: CurrencyCode = 'USD';
const UNITS_MAX = 99;

const numberOf = (value: unknown): number =>
  Math.min(UNITS_MAX, Math.max(0, Math.trunc(Number(value)) || 0));

export interface SampleCart {
  /** The answer at one of `CART_PATHS`; `null` for another path. */
  readonly answer: (
    path: string,
    body: Readonly<Record<string, unknown>>,
    locale: string,
  ) => CartAnswer | null;
}

export function createSampleCart(): SampleCart {
  const units = new Map<string, number>();
  let note = '';

  const shown = (locale: string): CartAnswer => {
    const formatters = createFormatters({ locale, timeZone: 'UTC' });
    const lines = SAMPLE.products.flatMap((product) =>
      product.variants
        .filter(({ id }) => units.has(id))
        .map((variant) => ({ product, variant, quantity: units.get(variant.id) ?? 0 })),
    );
    const totals = lines.map(({ variant, quantity }) => multiplyMoney(variant.price, quantity));
    const total = formatters.money(sumMoney(CURRENCY, totals));
    const itemCount = lines.reduce((count, { quantity }) => count + quantity, 0);
    return {
      message: null,
      cart: {
        lines: lines.map(({ product, variant, quantity }, index): ShownCartLine => {
          const [picture] = product.images;
          return {
            id: variant.id,
            title: product.title,
            variant: product.variants.length > 1 ? variant.title : null,
            href: `/products/${product.handle}`,
            image:
              picture === undefined
                ? null
                : {
                    url: picture.url,
                    alt: picture.alt,
                    width: picture.width,
                    height: picture.height,
                  },
            properties: [],
            quantity,
            maxQuantity: UNITS_MAX,
            unitPrice: formatters.money(variant.price),
            compareAtPrice: null,
            total: formatters.money(totals[index] ?? variant.price),
            problem: null,
          };
        }),
        itemCount,
        subtotal: total,
        discount: null,
        discountCodes: [],
        automaticDiscounts: [],
        total,
        taxesIncluded: false,
        isPrepared: false,
        note,
        checkoutReady: itemCount > 0,
        announcement: String(itemCount),
        notices: [],
      },
    };
  };

  const set = (id: unknown, quantity: number): void => {
    if (typeof id !== 'string') return;
    if (quantity === 0) units.delete(id);
    else units.set(id, quantity);
  };

  return {
    answer(path, body, locale) {
      switch (path) {
        // A code is accepted and does nothing: discounts belong to a store.
        case CART_PATHS.discount:
        case CART_PATHS.read:
          break;
        case CART_PATHS.add: {
          const { variantId } = body;
          const known = units.get(String(variantId)) ?? 0;
          set(variantId, numberOf(known + numberOf(body.quantity)));
          break;
        }
        case CART_PATHS.change:
          set(body.lineId, numberOf(body.quantity));
          break;
        case CART_PATHS.note:
          note = typeof body.note === 'string' ? body.note.slice(0, 500) : '';
          break;
        default:
          return null;
      }
      return shown(locale);
    },
  };
}

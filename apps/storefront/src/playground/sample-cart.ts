// The cart the playground's sample shopper has: a line as it should be, one on sale with
// properties and more units than are left, and one that is no longer sold, with a notice.
import { createFormatters } from '@sb/i18n';
import { type CartAnswer, SAMPLE } from '@sb/theme-sdk/runtime';

import { translatorFor } from '../i18n.ts';
import { emptyCart } from '../shopper/cart-text.ts';

export function sampleCart(empty: boolean): CartAnswer {
  const t = translatorFor('en');
  const nothing = emptyCart('USD', {
    formatters: createFormatters({ locale: 'en', timeZone: 'UTC' }),
    t,
    previewToken: null,
    lineMax: 9_999,
  });
  if (empty) return { cart: nothing, message: null };
  const [picture] = SAMPLE.product.images;
  const image =
    picture === undefined
      ? null
      : { url: picture.url, alt: picture.alt, width: picture.width, height: picture.height };
  const line = { image, properties: [], compareAtPrice: null, problem: null, maxQuantity: 9_999 };
  return {
    cart: {
      ...nothing,
      lines: [
        {
          ...line,
          id: 'line-1',
          title: 'Paper lantern',
          variant: 'Large / Red',
          href: '/products/paper-lantern',
          quantity: 2,
          unitPrice: '$24.00',
          total: '$48.00',
        },
        {
          ...line,
          id: 'line-2',
          title: 'Hand-thrown stoneware mug with a long name',
          variant: null,
          href: '/products/stoneware-mug',
          properties: [{ name: 'Engraving', value: 'For Ada' }],
          quantity: 5,
          maxQuantity: 3,
          unitPrice: '$18.00',
          compareAtPrice: '$22.00',
          total: '$90.00',
          problem: t('storefront.cart.onlyLeft', { count: 3 }),
        },
        {
          ...line,
          id: 'line-3',
          image: null,
          title: 'Wool throw',
          variant: null,
          href: null,
          quantity: 1,
          maxQuantity: 0,
          unitPrice: '$120.00',
          total: '$120.00',
          problem: t('storefront.cart.noLongerSold'),
        },
      ],
      itemCount: 8,
      subtotal: '$138.00',
      discount: '$13.80',
      automaticDiscounts: [],
      discountCodes: [
        {
          code: 'LANTERNS10',
          title: 'Lantern week',
          effect: t('storefront.cart.discount.amountOff', { amount: '$13.80' }),
          problem: null,
        },
      ],
      total: '$124.20',
      announcement: t('storefront.cart.items', { count: 8 }),
      notices: [
        {
          lineId: 'line-1',
          text: t('storefront.cart.priceChanged', {
            product: 'Paper lantern',
            previous: '$22.00',
            price: '$24.00',
          }),
        },
      ],
    },
    message: null,
  };
}

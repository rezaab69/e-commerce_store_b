// A store, a product and a collection as the Storefront API answers them, for the tests of the
// metadata and the structured data.
import type { StorefrontCollection, StorefrontImage, StorefrontProduct } from '@sb/theme-sdk';

import { translatorFor } from '../i18n.ts';
import type { StoreProfile } from '../stores/host.ts';

export const ORIGIN = 'https://lamps.example';

export const STORE: StoreProfile = {
  id: 'sto_01jxq6fd1ve7t9w5a8m2b3c4d5',
  handle: 'lamps',
  name: 'Lamp Works',
  status: 'active',
  countryCode: 'DE',
  currencyCode: 'EUR',
  defaultLocale: 'en-GB',
  timezone: 'Europe/Berlin',
  primaryDomain: 'lamps.example',
  theme: null,
  customerAccounts: true,
};

export const t = translatorFor('en-GB');

export function image(id: string, width = 2000, height = 1500): StorefrontImage {
  const widths = [320, 640, 960, 1280, 1920].filter((size) => size <= width);
  return {
    id,
    url: `https://cdn.example/${id}/${String(width)}.webp`,
    width,
    height,
    alt: 'A brass lamp on a desk',
    focalPoint: null,
    placeholder: '#b08d57',
    sizes: widths.map((size) => ({
      width: size,
      url: `https://cdn.example/${id}/${String(size)}.webp`,
    })),
  };
}

const variant = {
  id: 'var_01jxq6fd1ve7t9w5a8m2b3c4db',
  title: 'Default',
  sku: 'LAMP-1',
  options: [],
  price: { amount: 4900, currency: 'EUR' },
  compareAtPrice: null,
  available: true,
  imageId: null,
};

export const PRODUCT = {
  id: 'prd_01jxq6fd1ve7t9w5a8m2b3c4d6',
  handle: 'brass-lamp',
  title: 'Brass desk lamp',
  vendor: 'Lamp Works',
  featuredImage: image('med_01'),
  price: { amount: 4900, currency: 'EUR' },
  compareAtPrice: null,
  priceVaries: false,
  available: true,
  rating: null,
  descriptionHtml: '<p>A warm <strong>brass</strong> lamp &amp; a linen shade.</p>',
  productType: 'Lighting',
  tags: [],
  images: [image('med_01'), image('med_02', 800, 800)],
  options: [],
  variants: [variant],
  seo: { title: null, description: null },
  publishedAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-02T00:00:00.000Z',
} as unknown as StorefrontProduct;

/** The product with other values. */
export function productWith(changes: Readonly<Record<string, unknown>>): StorefrontProduct {
  return { ...PRODUCT, ...changes };
}

/** The product in two sizes, one sold out. */
export const SIZED_PRODUCT = {
  ...PRODUCT,
  options: [{ name: 'Size', values: ['S', 'L'] }],
  variants: [
    { ...variant, id: 'var_01jxq6fd1ve7t9w5a8m2b3c4e1', title: 'S', sku: 'LAMP-S', options: ['S'] },
    {
      ...variant,
      id: 'var_01jxq6fd1ve7t9w5a8m2b3c4e2',
      title: 'L',
      sku: null,
      options: ['L'],
      price: { amount: 6900, currency: 'EUR' },
      available: false,
    },
  ],
} as unknown as StorefrontProduct;

export const COLLECTION = {
  id: 'col_01jxq6fd1ve7t9w5a8m2b3c4d7',
  handle: 'lighting',
  title: 'Lighting',
  descriptionHtml: '<p>Lamps for every room.</p>',
  image: null,
  seo: { title: null, description: null },
  updatedAt: '2026-12-02T00:00:00.000Z',
} as unknown as StorefrontCollection;

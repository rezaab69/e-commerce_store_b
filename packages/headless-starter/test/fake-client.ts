// A small shop in memory, as the Storefront API would answer.
import type {
  Cart,
  CartLine,
  CheckoutPaymentMethod,
  Money,
  StorefrontClient,
  StorefrontOrder,
  StorefrontProduct,
  StorefrontStore,
} from '@sb/sdk/storefront';
import { vi } from 'vitest';

const euro = (amount: number): Money => ({ amount, currency: 'EUR' });
export const TOTAL = euro(5_390);

export const STORE: StorefrontStore = {
  id: 'store_1',
  handle: 'lamps',
  name: 'Lamp Works',
  status: 'active',
  countryCode: 'DE',
  currencyCode: 'EUR',
  defaultLocale: 'en',
  timezone: 'Europe/Berlin',
  primaryDomain: 'lamps.example.com',
  theme: null,
  customerAccounts: false,
  checkout: {
    phone: 'optional',
    company: 'hidden',
    orderNotes: false,
    marketingOptIn: false,
    termsRequired: true,
  },
  tracking: {
    consent: 'where_required',
    googleAnalyticsId: '',
    metaPixelId: '',
    tagManagerId: '',
  },
  appExtensions: [],
  policies: [],
  home: { title: null, description: null },
  isPasswordProtected: false,
  showsPlatformBadge: false,
  accessKey: null,
};

const variant = (id: string, title: string, available: boolean) => ({
  id,
  title,
  sku: null,
  options: [title],
  price: euro(4_900),
  compareAtPrice: null,
  available,
  imageId: null,
  metafields: [],
});

export const PRODUCT: StorefrontProduct = {
  id: 'prod_1',
  handle: 'brass-lamp',
  title: 'Brass lamp',
  vendor: null,
  featuredImage: null,
  secondImage: null,
  price: euro(4_900),
  compareAtPrice: null,
  priceVaries: false,
  available: true,
  rating: null,
  descriptionHtml: '<p>It shines.</p>',
  productType: null,
  tags: [],
  images: [],
  options: [{ name: 'Color', values: ['Gold', 'Black'] }],
  variants: [variant('var_1', 'Gold', false), variant('var_2', 'Black', true)],
  seo: { title: null, description: null },
  templateSuffix: null,
  publishedAt: null,
  updatedAt: '2026-12-29T10:00:00.000Z',
  metafields: [],
};

const LINE: CartLine = {
  id: 'line_1',
  quantity: 1,
  properties: [],
  variantId: 'var_2',
  productHandle: 'brass-lamp',
  productTitle: 'Brass lamp',
  variantTitle: 'Black',
  sku: null,
  options: ['Black'],
  image: null,
  unitPrice: euro(4_900),
  compareAtPrice: null,
  subtotal: euro(4_900),
  discount: euro(0),
  total: euro(4_900),
  availability: { available: true, reason: null, quantityAvailable: null },
  isCustom: false,
};

export const CART: Cart = {
  id: 'cart_1',
  status: 'active',
  isPrepared: false,
  currency: 'EUR',
  note: null,
  attributes: [],
  lines: [LINE],
  itemCount: 1,
  email: null,
  phone: '',
  shippingAddress: null,
  billingAddress: null,
  marketingOptIn: false,
  requiresShipping: true,
  shippingRate: null,
  discounts: [],
  automaticDiscounts: [],
  totals: {
    subtotal: euro(4_900),
    discountTotal: euro(0),
    shippingTotal: null,
    taxTotal: euro(0),
    total: euro(4_900),
    taxesIncluded: true,
    calculationVersion: 1,
  },
  notices: [],
  checkoutReady: true,
  version: 1,
  updatedAt: '2026-12-29T10:00:00.000Z',
  expiresAt: '2027-01-29T10:00:00.000Z',
};

const SHIPPED: Cart = {
  ...CART,
  totals: { ...CART.totals, shippingTotal: euro(490), total: TOTAL },
};

export const CASH: CheckoutPaymentMethod = {
  id: 'pay_cash',
  name: 'Cash on delivery',
  flow: 'manual',
  instructions: '',
  test: false,
};
export const ONLINE: CheckoutPaymentMethod = {
  id: 'pay_online',
  name: 'Card',
  flow: 'redirect',
  instructions: '',
  test: true,
};

const ORDER: StorefrontOrder = {
  name: '#1001',
  placedAt: '2026-12-29T10:00:00.000Z',
  status: 'open',
  financialStatus: 'pending',
  fulfillmentStatus: 'unfulfilled',
  test: false,
  email: 'ada@example.com',
  phone: '',
  note: '',
  lines: [
    {
      variantId: 'var_2',
      title: 'Brass lamp',
      variantTitle: 'Black',
      quantity: 1,
      properties: [],
      image: null,
      unitPrice: euro(4_900),
      subtotal: euro(4_900),
      discount: euro(0),
      total: euro(4_900),
    },
  ],
  discounts: [],
  shipping: { title: 'Standard', amount: euro(490), method: 'shipping', instructions: '' },
  taxes: [],
  totals: {
    subtotal: euro(4_900),
    discountTotal: euro(0),
    shippingTotal: euro(490),
    taxTotal: euro(0),
    total: TOTAL,
    refunded: euro(0),
    taxesIncluded: true,
  },
  fulfillments: [],
  shippingAddress: null,
  billingAddress: null,
  payment: { name: 'Card', instructions: '' },
};

const ANSWERS: Partial<StorefrontClient> = {
  getStorefrontStore: () => Promise.resolve(STORE),
  listStorefrontProducts: () =>
    Promise.resolve({ data: [PRODUCT], page: { nextCursor: null, hasMore: false } }),
  getStorefrontProduct: () => Promise.resolve(PRODUCT),
  createCart: () => Promise.resolve({ ...CART, token: 'secret' }),
  getCart: () => Promise.resolve(CART),
  addCartLine: () => Promise.resolve(CART),
  updateCartLine: () => Promise.resolve(CART),
  removeCartLine: () => Promise.resolve({ ...CART, lines: [], itemCount: 0 }),
  updateCart: () => Promise.resolve(CART),
  listCartShippingRates: () =>
    Promise.resolve({
      status: 'available',
      rates: [
        {
          code: 'standard',
          name: 'Standard',
          amount: euro(490),
          deliveryEstimate: '',
          selected: false,
          method: 'shipping',
          instructions: '',
        },
      ],
    }),
  selectCartShippingRate: () => Promise.resolve(SHIPPED),
  listCheckoutPaymentMethods: () => Promise.resolve({ required: true, data: [CASH, ONLINE] }),
  createPaymentSession: () =>
    Promise.resolve({
      id: 'pays_1',
      status: 'requires_action',
      amount: TOTAL,
      redirectUrl: 'https://bank.example.com/pay',
      expiresAt: '2026-12-29T10:30:00.000Z',
    }),
  completeCheckout: () =>
    Promise.resolve({
      status: 'completed',
      order: { id: 'order_1', name: '#1001', statusToken: 'order-token' },
    }),
  getStorefrontOrder: () => Promise.resolve(ORDER),
};

/** Every answer a mock, so that a test sees what was asked for. */
export function fakeClient(answers: Partial<StorefrontClient> = {}): StorefrontClient {
  const all = { ...ANSWERS, ...answers };
  return Object.fromEntries(
    Object.entries(all).map(([name, answer]) => [name, vi.fn(answer as () => unknown)]),
  ) as unknown as StorefrontClient;
}

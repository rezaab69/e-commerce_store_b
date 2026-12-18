// The store the quality gates measure: as a merchant would set one up, with a featured collection
// on the home page and a photo on every product, so that the pages weigh what real ones do.
import { test as setup } from '@playwright/test';

import { pngImage } from '../support/images.ts';
import {
  createCollection,
  createProduct,
  createStore,
  publishTemplate,
  signedUpMerchant,
  uploadImage,
} from '../support/merchant.ts';
import { writeQualityStore } from './store.ts';

// Addresses and handles must be new on every run against the same database; nothing under test
// reads this time.
// eslint-disable-next-line no-restricted-syntax -- a suffix unique to the run, not logic
const RUN = Date.now().toString(36);

/** Lamp finishes, one color for each product's photo. */
const FINISHES = [
  { name: 'Brass', color: [176, 141, 87] },
  { name: 'Copper', color: [184, 115, 51] },
  { name: 'Pewter', color: [142, 146, 143] },
  { name: 'Walnut', color: [93, 67, 44] },
  { name: 'Ivory', color: [236, 229, 210] },
  { name: 'Slate', color: [80, 90, 102] },
  { name: 'Olive', color: [108, 112, 66] },
  { name: 'Clay', color: [170, 98, 78] },
] as const;

setup('a store with a catalog to measure', async () => {
  // Signing up waits for the worker's email; each photo waits for the worker's inspection.
  setup.setTimeout(180_000);
  const merchant = await signedUpMerchant(`quality-${RUN}@example.test`);
  const store = await createStore(merchant, {
    name: 'Quality Lamps',
    handle: `quality-${RUN}`,
    defaultLocale: 'en',
  });
  const products = [];
  for (const [index, { name, color }] of FINISHES.entries()) {
    const image = await uploadImage(
      merchant,
      store.id,
      pngImage(1200, 900, color),
      `${name.toLowerCase()}.png`,
    );
    products.push(
      await createProduct(merchant, store.id, {
        title: `${name} desk lamp`,
        vendor: 'Lamp Works',
        productType: 'Lamp',
        tags: ['desk'],
        price: 6_900 + index * 500,
        option: { name: 'Shade', values: ['Linen', 'Paper', 'Glass'] },
        media: [image],
      }),
    );
  }
  const collection = await createCollection(
    merchant,
    store.id,
    'Desk lamps',
    products.map(({ id }) => id),
  );
  await publishTemplate(merchant, store.id, 'index', {
    schemaVersion: 1,
    sections: {
      hero: { type: 'hero' },
      featured: { type: 'featured-collection', settings: { collection: collection.id } },
      collections: { type: 'collection-list' },
      intro: { type: 'rich-text', settings: { alignment: 'center' } },
    },
    order: ['hero', 'featured', 'collections', 'intro'],
  });
  writeQualityStore({
    handle: store.handle,
    paths: {
      index: '/',
      product: `/products/${products[0]?.handle ?? ''}`,
      collection: `/collections/${collection.handle}`,
      'list-collections': '/collections',
      search: '/search?q=lamp',
      cart: '/cart',
      '404': '/no-such-page',
    },
  });
});

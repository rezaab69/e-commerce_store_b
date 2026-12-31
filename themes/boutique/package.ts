// `@sb/theme-boutique/package`: what the platform reads of this theme without React (P3-WP2; P5-WP10). The
// templates it does not have of its own are the base theme's, made of sections both have.
import { BASE_THEME } from '@sb/theme-base/package';
import type { ThemeManifest, ThemePackage } from '@sb/theme-sdk/document';

import { en, fa } from './locales.ts';
import manifest from './manifest.json' with { type: 'json' };
import collectionTemplate from './templates/collection.json' with { type: 'json' };
import indexTemplate from './templates/index.json' with { type: 'json' };
import productTemplate from './templates/product.json' with { type: 'json' };

export const BOUTIQUE_THEME: ThemePackage = Object.freeze({
  slug: 'boutique',
  name: 'Boutique',
  author: 'StoreBuilder',
  // Verified boundary: the manifest is the SDK's own output, checked against the code by lint.
  manifest: manifest as unknown as ThemeManifest,
  templates: Object.freeze({
    ...BASE_THEME.templates,
    collection: collectionTemplate,
    index: indexTemplate,
    product: productTemplate,
  }),
  locales: Object.freeze({ en, fa }),
  defaultLocale: 'en',
});

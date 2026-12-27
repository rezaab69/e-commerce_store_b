// `@sb/theme-bazaar/package`: what the platform reads of this theme without React (P3-WP2; P5.8.2). The
// templates it does not have of its own are the base theme's, made of sections both have.
import { BASE_THEME } from '@sb/theme-base/package';
import type { ThemeManifest, ThemePackage } from '@sb/theme-sdk/document';

import { en, fa } from './locales.ts';
import manifest from './manifest.json' with { type: 'json' };
import indexTemplate from './templates/index.json' with { type: 'json' };
import collectionTemplate from './templates/collection.json' with { type: 'json' };

export const BAZAAR_THEME: ThemePackage = Object.freeze({
  slug: 'bazaar',
  name: 'Bazaar',
  author: 'StoreBuilder',
  // Verified boundary: the manifest is the SDK's own output, checked against the code by lint.
  manifest: manifest as unknown as ThemeManifest,
  templates: Object.freeze({
    ...BASE_THEME.templates,
    index: indexTemplate,
    collection: collectionTemplate,
  }),
  locales: Object.freeze({ en, fa }),
  defaultLocale: 'en',
});

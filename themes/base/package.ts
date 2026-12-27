// `@sb/theme-base/package`: what the platform reads of this theme without React (P3-WP2): its
// manifest, written by `pnpm --filter @sb/theme-base manifest` and checked by its lint, the
// default templates a store receives when it installs the theme, and its text for the editor.
import type { ThemeManifest, ThemePackage } from '@sb/theme-sdk/document';

import manifest from './manifest.json' with { type: 'json' };
import indexTemplate from './templates/index.json' with { type: 'json' };
import productTemplate from './templates/product.json' with { type: 'json' };
import listCollectionsTemplate from './templates/list-collections.json' with { type: 'json' };
import collectionTemplate from './templates/collection.json' with { type: 'json' };
import searchTemplate from './templates/search.json' with { type: 'json' };
import pageTemplate from './templates/page.json' with { type: 'json' };
import blogTemplate from './templates/blog.json' with { type: 'json' };
import articleTemplate from './templates/article.json' with { type: 'json' };
import policyTemplate from './templates/policy.json' with { type: 'json' };
import cartTemplate from './templates/cart.json' with { type: 'json' };
import passwordTemplate from './templates/password.json' with { type: 'json' };
import notFoundTemplate from './templates/404.json' with { type: 'json' };
import groupHeaderTemplate from './templates/group.header.json' with { type: 'json' };
import groupFooterTemplate from './templates/group.footer.json' with { type: 'json' };
import en from './locales/en.json' with { type: 'json' };
import fa from './locales/fa.json' with { type: 'json' };

export const BASE_THEME: ThemePackage = Object.freeze({
  slug: 'base',
  name: 'Base',
  author: 'StoreBuilder',
  // Verified boundary: the manifest is the SDK's own output, checked against the code by lint.
  manifest: manifest as unknown as ThemeManifest,
  templates: Object.freeze({
    index: indexTemplate,
    product: productTemplate,
    'list-collections': listCollectionsTemplate,
    collection: collectionTemplate,
    search: searchTemplate,
    page: pageTemplate,
    blog: blogTemplate,
    article: articleTemplate,
    policy: policyTemplate,
    cart: cartTemplate,
    password: passwordTemplate,
    '404': notFoundTemplate,
    'group.header': groupHeaderTemplate,
    'group.footer': groupFooterTemplate,
  }),
  locales: Object.freeze({ en, fa }),
  defaultLocale: 'en',
});

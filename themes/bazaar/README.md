# `@sb/theme-bazaar`

The first-party theme Bazaar (P5-WP8, [storefront §3](../../docs/architecture/05-storefront-and-theme-engine.md)): for stores with many products, such as groceries, electronics or tools: search always open, categories and offers first, dense lists.

It shares the base theme's sections, settings and styles (`@sb/theme-base/kit`) and text (`@sb/theme-base/locales`), and has of its own: a header with the search field open, `category-strip`, `promo-grid` and `service-bar`; looks: market, fresh, night. Templates it does not ship are the base theme's (`package.ts`).

- `pnpm --filter @sb/theme-bazaar manifest` writes `manifest.json`; `lint` fails when it is out of date. A change to the manifest or the templates needs a new `version` in `src/theme.tsx`, also when the change came from the base theme.
- `src/theme.test.tsx` runs the checks every first-party theme passes. `pnpm test:quality` measures it with axe and the JavaScript budget, and the visual baselines hold its pages.

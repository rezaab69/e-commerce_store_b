# `@sb/theme-atelier`

The first-party theme Atelier (P5-WP8, [storefront §3](../../docs/architecture/05-storefront-and-theme-engine.md)): for a few things with a story, such as fashion, ceramics or jewelry: serif headings, much space, tall pictures.

It shares the base theme's sections, settings and styles (`@sb/theme-base/kit`) and text (`@sb/theme-base/locales`), and has of its own: a centered header, `split-hero`, `lookbook` (a picture beside the products in it) and `statement`; looks: ivory, ink, rose. Templates it does not ship are the base theme's (`package.ts`).

- `pnpm --filter @sb/theme-atelier manifest` writes `manifest.json`; `lint` fails when it is out of date. A change to the manifest or the templates needs a new `version` in `src/theme.tsx`, also when the change came from the base theme.
- `src/theme.test.tsx` runs the checks every first-party theme passes. `pnpm test:quality` measures it with axe and the JavaScript budget, and the visual baselines hold its pages.

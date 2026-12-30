# @sb/theme-cli

`sb-theme`, the tool partners build themes with (THM-016; [storefront §17](../../docs/architecture/05-storefront-and-theme-engine.md), [ADR-028](../../docs/adr/0028-partner-themes-are-reviewed-and-built-in.md)). How to use it is a page for developers: [`apps/web/content/developers/themes.md`](../../apps/web/content/developers/themes.md).

| Where | Holds |
| --- | --- |
| `src/run.ts` | The commands, and what they print |
| `src/dev.ts` · `src/vite.ts` · `src/preview/` | The preview: a Vite server that renders a theme's pages on the server, with sample data or a store's. Node cannot load `.tsx`, so everything that needs a theme's code goes through Vite |
| `src/submit.ts` | Sends the theme to the API |
| `starter/` | The theme `init` copies. It uses the public SDK only, passes `sb-theme check` (part of `pnpm lint`) and the quality matrix of the platform's own themes (`src/quality.test.tsx`) |

The preview differs from a store in two places: the cart is a sample cart, also with a store's data, and the search field suggests nothing.

In this repository: `pnpm --filter @sb/theme-cli exec sb-theme dev starter`.

**It is not published.** The package is private until the owner has chosen its name on npm, as the theme SDK is.

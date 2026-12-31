# `@sb/theme-boutique`

The first-party theme Boutique (P5-WP10, [storefront §3](../../docs/architecture/05-storefront-and-theme-engine.md)): for women's clothing. Tall pictures, colors and sizes in every list, a size guide, looks to shop from and a wish list.

It shares the base theme's sections, settings and styles (`@sb/theme-base/kit`, and `@sb/theme-base/kit/client` for what runs in the browser) and text (`@sb/theme-base/locales`), and lists products in its own card wherever a shared section does (`sharedSectionsWith`). Of its own it has:

| Part | What it does |
| --- | --- |
| `header` | Menus that unfold over the page with the picture of their collection, the wish list, the bag; a menu of its own on phones |
| `campaign` | One to several wide pictures with words over or beside them. It never moves by itself |
| `category-mosaic`, `product-rail`, `shop-the-look`, `editorial`, `promises` | Categories as pictures; pieces of up to four collections behind tabs; a picture with its pieces marked in it; a story with two pictures; short promises with icons |
| `product-main` | A gallery that opens as large as the screen, colors as dots, the size guide, a bar to buy that stays, fabric and care from the product's metafields |
| The card (`components/piece-card.tsx`) | The next picture under a mouse, the colors as dots, a heart, and sizes to choose without leaving the list |
| Looks | pearl, rosewood, sage, noir, riviera, jasmine; each with fonts for Persian |

Templates it does not ship are the base theme's (`package.ts`).

## What a merchant can set up

- **Size chart**: in the variant picker's settings, a line per size and a column per measurement: `Size | Bust | Waist`, then `S | 84-87 | 66-69`. A product with its own chart has it in a metafield with the key `size_chart`. The guide converts between centimetres and inches and finds the size that fits what a shopper measured; the measurements never leave the page.
- **Colors**: the names of common colors in English and Persian are known (`src/colors.ts`). Others are named in Theme settings → Product cards, a line each: `Desert rose = #c98b7b`.
- **Fabric, care, fit**: any text, number, date or yes/no metafield of a product that shoppers may see appears under "Details".

## Wish list

It lives in the shopper's browser (`localStorage`, at most 60 pieces) and nowhere else: no account is needed, and the store learns nothing from it. It holds no prices, which would go stale. Public pages stay the same for everyone, so hearts and the count appear once the page's script runs.

## Working on it

- `pnpm --filter @sb/theme-boutique manifest` writes `manifest.json`; `lint` fails when it is out of date. A change to the manifest or the templates needs a new `version` in `src/theme.tsx`, also when the change came from the base theme.
- `src/theme.test.tsx` runs the checks every first-party theme passes; the other tests cover its own parts. `pnpm test:quality` measures it with axe and the JavaScript budget, and the visual baselines hold its pages.
- Its playground and demo show the clothing store of the SDK (`fashionSample`), whose garments are drawn: there are no photographs in the repository.
